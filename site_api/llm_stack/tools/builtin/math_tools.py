"""
site_api/llm_stack/tools/builtin/math_tools.py — Lightweight math / utility tools.

These are examples that show how to expose existing project functions
(notably the protein-pipeline metrics) to the LLM.
"""

from __future__ import annotations

import ast
import math
import operator
from typing import Any

from site_api.llm_stack.tools.base import Tool, ToolResult


_BINARY = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
           ast.Div: operator.truediv, ast.Pow: operator.pow, ast.Mod: operator.mod,
           ast.FloorDiv: operator.floordiv}
_FUNCTIONS = {name: getattr(math, name) for name in (
    "sqrt", "sin", "cos", "tan", "log", "log10", "exp", "ceil", "floor", "fabs"
)}


def _calculate(expression: str) -> int | float:
    if len(expression) > 512:
        raise ValueError("expression too long")
    tree = ast.parse(expression.strip(), mode="eval")
    if sum(1 for _ in ast.walk(tree)) > 100:
        raise ValueError("expression too complex")

    def visit(node: ast.AST) -> int | float:
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            value = node.value
        elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
            value = visit(node.operand)
            if isinstance(node.op, ast.USub):
                value = -value
        elif isinstance(node, ast.BinOp) and type(node.op) in _BINARY:
            left, right = visit(node.left), visit(node.right)
            if isinstance(node.op, ast.Pow) and abs(right) > 100:
                raise ValueError("exponent too large")
            value = _BINARY[type(node.op)](left, right)
        elif isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == "math" and node.attr in ("pi", "e", "tau"):
            value = getattr(math, node.attr)
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name) and node.func.value.id == "math" and node.func.attr in _FUNCTIONS and not node.keywords:
            value = _FUNCTIONS[node.func.attr](*(visit(arg) for arg in node.args))
        else:
            raise ValueError("unsupported expression")
        if type(value) not in (int, float) or abs(value) > 1e100 or not math.isfinite(value):
            raise ValueError("result outside numeric limits")
        return value

    return visit(tree.body)


class CalculatorTool(Tool):
    """Evaluate a simple arithmetic expression safely."""

    @property
    def name(self) -> str:
        return "calculator"

    @property
    def description(self) -> str:
        return "Evaluate a basic arithmetic expression (supports +, -, *, /, **, parentheses, math.*). Returns the numeric result."

    async def run(self, *, expression: str) -> ToolResult:
        if not expression or not expression.strip():
            return ToolResult(success=False, content="", error="expression is empty")
        try:
            result = _calculate(expression)
        except Exception as e:
            return ToolResult(success=False, content="", error=f"calculation failed: {e}")
        return ToolResult(success=True, content=str(result), data={"result": result})


class CurrentDateTimeTool(Tool):
    """Return the current date / time in ISO 8601."""

    @property
    def name(self) -> str:
        return "current_datetime"

    @property
    def description(self) -> str:
        return "Return the current date and time in ISO 8601 format (UTC) and the local server timezone."

    async def run(self, **kwargs: Any) -> ToolResult:
        from datetime import UTC, datetime

        now = datetime.now(tz=UTC)
        return ToolResult(
            success=True,
            content=now.isoformat(),
            data={"utc": now.isoformat(), "timezone": str(now.tzinfo)},
        )


class JsonExtractTool(Tool):
    """Extract a value from a JSON document using a dotted path (e.g. `data.user.name`)."""

    @property
    def name(self) -> str:
        return "json_extract"

    @property
    def description(self) -> str:
        return "Extract a value from a JSON document using a dotted path (e.g. 'data.user.name'). Returns the JSON-encoded value."

    async def run(self, *, document: dict[str, Any], path: str) -> ToolResult:
        import json

        if not isinstance(document, dict):
            return ToolResult(success=False, content="", error="document must be a JSON object")
        if not path:
            return ToolResult(success=False, content="", error="path is empty")
        cur: Any = document
        for part in path.split("."):
            if isinstance(cur, dict) and part in cur:
                cur = cur[part]
            else:
                return ToolResult(success=False, content="", error=f"path '{path}' not found at '{part}'")
        return ToolResult(success=True, content=json.dumps(cur, ensure_ascii=False, indent=2), data=cur)
