"""
Quick smoke test of the LLM stack.
Run from project root: python -m site_api.llm_stack.smoke_test
"""

import sys
sys.path.insert(0, '.')

import asyncio
import inspect
import logging
from site_api.llm_stack import (
    list_providers,
    rag_chain,
    registry,
    chat,
    stream_chat,
)


logger = logging.getLogger(__name__)


async def main():
    logging.basicConfig(level=logging.INFO)
    logger.info("=" * 60)
    logger.info("LLM Stack Smoke Test")
    logger.info("=" * 60)

    logger.info("\n[1] list_providers():")
    logger.info("%s", list_providers())

    logger.info("\n[2] Hash embedding:")
    from site_api.llm_stack.rag import get_embedding_model
    emb = get_embedding_model("hash")
    v = await emb.embed("hello world")
    logger.info(f"  dim={len(v)}, first 3={v[:3]}")

    logger.info("\n[3] RAG chain:")
    await rag_chain.add_text("ESM-2 is a protein language model from Meta.", metadata={"source": "esm2.txt"})
    await rag_chain.add_text("ProteinMPNN designs protein sequences.", metadata={"source": "mpnn.txt"})
    results = await rag_chain.retriever.retrieve("What is ESM-2?", top_k=2)
    logger.info(f"  retrieved {len(results)} chunks, top score={results[0].score:.3f}")
    for r in results:
        logger.info(f"   - [{r.score:.3f}] {r.chunk.content[:80]}")

    logger.info("\n[4] Tool registry (built-in tools):")
    from site_api.llm_stack.tools.builtin.math_tools import CalculatorTool, CurrentDateTimeTool
    from site_api.llm_stack.tools.builtin.portfolio import PortfolioPagesTool
    registry.register(CalculatorTool())
    registry.register(CurrentDateTimeTool())
    registry.register(PortfolioPagesTool())
    logger.info(f"  registered: {registry.names()}")

    out = await registry.execute("calculator", {"expression": "2 + 3 * 4"})
    logger.info(f"  calculator(2+3*4) = {out!r}")

    pages = await registry.execute("portfolio_pages", {})
    logger.info(f"  portfolio_pages: {len(pages)} chars")

    logger.info("\n[5] LangGraph StateGraph (echo nodes):")
    from site_api.llm_stack.langgraph_layer import GraphState, StateGraph
    g = StateGraph(name="smoke")
    g.add_node("a", lambda s: s.scratch.update({"a_out": "A"}))
    g.add_node("b", lambda s: s.scratch.update({"b_out": s.scratch.get("a_out", "") + "B"}))
    g.add_node("c", lambda s: s.scratch.update({"c_out": s.scratch.get("b_out", "") + "C"}))
    g.add_edge("a", "b")
    g.add_edge("b", "c")
    g.set_entry_point("a")
    g.set_finish_point("c")
    state = GraphState()
    result = await g.arun(state)
    logger.info(f"  result: {result.scratch}")
    assert result.scratch.get("c_out") == "ABC"

    logger.info("\n[6] MCP server:")
    from site_api.llm_stack.mcp import MCPServer, default_toolset
    server = MCPServer(toolset=default_toolset())
    info = await server.handle_request({"method": "initialize", "id": 1, "jsonrpc": "2.0"})
    logger.info(f"  initialize: {info['result']['serverInfo']}")
    tools_resp = await server.handle_request({"method": "tools/list", "id": 2, "jsonrpc": "2.0"})
    logger.info(f"  tools/list: {len(tools_resp['result']['tools'])} tools")
    call_resp = await server.handle_request({
        "method": "tools/call",
        "id": 3,
        "jsonrpc": "2.0",
        "params": {"name": "calculator", "arguments": {"expression": "10 * 10"}},
    })
    logger.info(f"  tools/call calculator: {call_resp['result']}")

    logger.info("\n[7] Module-level chat fn:")
    logger.info("  chat is a coroutine function: %s", asyncio.iscoroutinefunction(chat))
    logger.info("  stream_chat is async generator: %s", inspect.isasyncgenfunction(stream_chat))

    logger.info("\n" + "=" * 60)
    logger.info("ALL SMOKE TESTS PASSED")
    logger.info("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
