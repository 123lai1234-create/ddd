"""
Tests for site_api.services — serialize functions, cache behaviour,
and business logic that doesn't require a real DB connection.
"""

from __future__ import annotations

import unittest
from datetime import date, datetime
from unittest.mock import patch

# Import the service functions directly (no FastAPI bootstrap needed)
from site_api.services import (
    gc_content,
    serialize_sequence_row,
    serialize_sequencing_run_row,
    serialize_market_instrument_row,
    serialize_market_bar_row,
    fetch_interaction_rows,
    fetch_variant_rows,
    fetch_population_rows,
    fetch_economic_rows,
    fetch_structure_prediction_rows,
    fetch_opentargets_rows,
    fetch_chembl_rows,
    chunk_text_for_rag,
    build_sequence_rag_documents,
    build_knowledge_rag_documents,
    _cached_summary,
    _summary_cache,
    _CACHE_TTL,
)


# ─────────────────────────────────────────────────────────────────────
# gc_content
# ─────────────────────────────────────────────────────────────────────

class TestGcContent(unittest.TestCase):
    def test_all_gc(self):
        assert gc_content("GGCC") == 100.0

    def test_no_gc(self):
        assert gc_content("AATT") == 0.0

    def test_mixed(self):
        assert gc_content("ATGC") == 50.0

    def test_empty(self):
        assert gc_content("") == 0.0

    def test_case_insensitive(self):
        assert gc_content("atgc") == 50.0

    def test_dna_sequence(self):
        assert gc_content("ACGTACGT") == 50.0

    def test_single_base(self):
        assert gc_content("G") == 100.0
        assert gc_content("A") == 0.0


# ─────────────────────────────────────────────────────────────────────
# serialize_sequence_row
# ─────────────────────────────────────────────────────────────────────

class TestSerializeSequenceRow(unittest.TestCase):
    def test_basic(self):
        row = (1, "protein", "UniProt", "P53_HUMAN", "kinase",
               "Tumor protein p53", "Homo sapiens", "MEEPQSDPSV", 10,
               "Tumor suppressor", None, datetime(2024, 1, 1))
        result = serialize_sequence_row(row)
        assert result["id"] == 1
        assert result["sourceName"] == "UniProt"
        assert result["sourceId"] == "P53_HUMAN"
        assert result["sequence"] == "MEEPQSDPSV"
        assert result["sequenceLength"] == 10
        assert result["organism"] == "Homo sapiens"

    def test_missing_optional_fields(self):
        row = (1, "protein", "UniProt", "P53_HUMAN", "kinase",
               "", "", "M", 1, "", None, None)
        result = serialize_sequence_row(row)
        assert result["displayName"] == ""
        assert result["description"] == ""
        assert result["fetchedAt"] is None


class TestSerializeMarketInstrumentRow(unittest.TestCase):
    def test_basic(self):
        row = (1, "stock", "TWSE", "2330", "TSMC", "TWSE", "TWD",
               "TWSE", None, None, datetime(2024, 6, 1))
        result = serialize_market_instrument_row(row)
        assert result["symbol"] == "2330"
        assert result["market"] == "TWSE"
        assert result["displayName"] == "TSMC"
        assert result["currency"] == "TWD"
        assert result["referenceUrl"] is None
        assert result["fetchedAt"] == "2024-06-01T00:00:00"


class TestSerializeMarketBarRow(unittest.TestCase):
    def test_basic(self):
        row = (1, "TWSE", "2330", "TSMC", "stock", "TWSE", None,
               date(2024, 6, 1), 950, 960, 945, 955, None, 50000,
               None, None, None, datetime(2024, 6, 1))
        result = serialize_market_bar_row(row)
        assert result["symbol"] == "2330"
        assert result["tradeDate"] == "2024-06-01"
        assert result["open"] == 950.0
        assert result["high"] == 960.0
        assert result["low"] == 945.0
        assert result["close"] == 955.0
        assert result["volume"] == 50000
        assert isinstance(result["open"], float)
        assert isinstance(result["volume"], int)


class TestFetchRows(unittest.TestCase):
    def assert_row(self, fetch, row, expected):
        with patch("site_api.services.get_connection") as connection:
            database = connection.return_value.__enter__.return_value
            database.execute.return_value.fetchall.return_value = [row]
            [result] = fetch()
        assert {key: result[key] for key in expected} == expected

    def test_variant(self):
        row = (1, 'ClinVar', '42', 'TP53', 'Test variant', 'Benign', [], None, 'SNV', '17', 42, None, None)
        self.assert_row(fetch_variant_rows, row, {'geneSymbol': 'TP53', 'position': 42})

    def test_population(self):
        row = (1, 'gnomAD', '42', 'TP53', 'test', 0.005, 2, {}, None, None)
        self.assert_row(fetch_population_rows, row, {'geneSymbol': 'TP53', 'alleleFrequency': 0.005})

    def test_interaction(self):
        row = (1, 'STRING', '42', 'A', 'B', 999.5, None, None, None, 9606, None, None)
        self.assert_row(fetch_interaction_rows, row, {'proteinA': 'A', 'proteinB': 'B', 'combinedScore': 999.5})

    def test_economic(self):
        row = (1, 'FRED', 'GDP', date(2024, 1, 1), 100, 'GDP', 'annual', 'USD', None)
        self.assert_row(fetch_economic_rows, row, {'seriesId': 'GDP', 'observationDate': '2024-01-01', 'value': 100})

    def test_structure_prediction(self):
        row = (1, 'AlphaFold', 'P04637', 'AF-P04637-F1', 'TP53', 'Human', 85, None, None, 393, datetime(2024, 1, 1))
        self.assert_row(fetch_structure_prediction_rows, row, {'entryId': 'AF-P04637-F1', 'confidenceAvg': 85, 'fetchedAt': '2024-01-01T00:00:00'})

    def test_opentargets(self):
        row = (1, 'OpenTargets', '42', 'ENSG1', 'TP53', 'D1', 'Example', 0.85, {}, [], None, None)
        self.assert_row(fetch_opentargets_rows, row, {'targetId': 'ENSG1', 'overallScore': 0.85})

    def test_chembl(self):
        row = (1, 'ChEMBL', '42', 'Paracetamol', 'CHEMBL1', None, None, None, None, None, None, 4, None, None)
        self.assert_row(fetch_chembl_rows, row, {'moleculeName': 'Paracetamol', 'moleculeChemblId': 'CHEMBL1', 'maxPhase': 4})


# ─────────────────────────────────────────────────────────────────────
# serialize_sequencing_run_row
# ─────────────────────────────────────────────────────────────────────

class TestSerializeSequencingRunRow(unittest.TestCase):
    def test_basic(self):
        row = (1, "SRA", "SRR12345678", None, None, None, None,
               "Homo sapiens", "RNA-Seq", None, None, "ILLUMINA", None,
               1000000000, None, None, None, None, None, None)
        result = serialize_sequencing_run_row(row)
        assert result["sourceId"] == "SRR12345678"
        assert result["organism"] == "Homo sapiens"
        assert result["libraryStrategy"] == "RNA-Seq"
        assert result["readCount"] == 1000000000


# ─────────────────────────────────────────────────────────────────────
# chunk_text_for_rag
# ─────────────────────────────────────────────────────────────────────

class TestChunkTextForRag(unittest.TestCase):
    def test_empty_text(self):
        assert chunk_text_for_rag("") == []
        assert chunk_text_for_rag(None) == []

    def test_short_text_single_chunk(self):
        text = "This is a short text."
        chunks = chunk_text_for_rag(text, chunk_size=900)
        assert len(chunks) == 1
        assert chunks[0] == text

    def test_long_text_multiple_chunks(self):
        text = "Word " * 500
        chunks = chunk_text_for_rag(text, chunk_size=500, chunk_overlap=50)
        assert len(chunks) > 1
        for chunk in chunks:
            assert len(chunk) <= 600

    def test_none_returns_empty_list(self):
        assert chunk_text_for_rag(None) == []

    def test_whitespace_only(self):
        assert chunk_text_for_rag("   \n\t  ") == []


# ─────────────────────────────────────────────────────────────────────
# build_sequence_rag_documents
# ─────────────────────────────────────────────────────────────────────

class TestBuildSequenceRagDocuments(unittest.TestCase):
    def test_empty_sequences(self):
        assert build_sequence_rag_documents([]) == []

    def test_single_sequence(self):
        records = [{
            "sourceId": "P53_HUMAN",
            "displayName": "Tumor protein p53",
            "organism": "Homo sapiens",
            "sequence": "MEEPQSDPSVEPPLSQETFSDLWKLLPEN",
            "description": "Tumor suppressor",
            "sourceName": "UniProt",
        }]
        docs = build_sequence_rag_documents(records)
        assert len(docs) >= 1
        first_doc = docs[0]
        content_lower = first_doc["text"].lower()
        # Should contain some identifying info
        assert ("p53" in content_lower or "tumor" in content_lower
                or "P53" in first_doc["text"])

    def test_multiple_sequences(self):
        records = [{
            "sourceId": f"RECORD{i}",
            "displayName": f"Protein {i}",
            "organism": "Homo sapiens",
            "sequence": "M" * 50,
            "description": f"Description {i}",
            "sourceName": "Test",
        } for i in range(3)]
        docs = build_sequence_rag_documents(records)
        assert len(docs) >= len(records)


# ─────────────────────────────────────────────────────────────────────
# build_knowledge_rag_documents
# ─────────────────────────────────────────────────────────────────────

class TestBuildKnowledgeRagDocuments(unittest.TestCase):
    def test_empty(self):
        assert build_knowledge_rag_documents([]) == []

    def test_single_record(self):
        records = [{
            "sourceId": "12345",
            "title": "Kinase inhibitors in cancer therapy",
            "summaryText": "This paper reviews kinase inhibitors...",
            "sourceName": "PubMed",
        }]
        docs = build_knowledge_rag_documents(records)
        assert len(docs) >= 1
        assert "12345" in docs[0]["text"] or "kinase" in docs[0]["text"].lower()

    def test_record_without_abstract(self):
        records = [{"sourceId": "99999", "title": "Test paper",
                   "summaryText": "", "sourceName": "PubMed"}]
        docs = build_knowledge_rag_documents(records)
        assert len(docs) >= 1


# ─────────────────────────────────────────────────────────────────────
# _cached_summary
# ─────────────────────────────────────────────────────────────────────

class TestCachedSummary(unittest.TestCase):
    def setUp(self):
        _summary_cache.clear()

    def tearDown(self):
        _summary_cache.clear()

    def test_cache_hit(self):
        call_count = 0

        def expensive_fn():
            nonlocal call_count
            call_count += 1
            return {"value": 42}

        result1 = _cached_summary("test-key-1", expensive_fn)
        assert result1 == {"value": 42}
        assert call_count == 1

        # Cache hit — does NOT re-run fn
        result2 = _cached_summary("test-key-1", expensive_fn)
        assert result2 == {"value": 42}
        assert call_count == 1

    def test_different_keys_independent(self):
        call_count = 0

        def fn():
            nonlocal call_count
            call_count += 1
            return {"n": call_count}

        _cached_summary("key-a", fn)
        _cached_summary("key-b", fn)
        assert call_count == 2

    def test_cache_miss_after_ttl_bypassed(self):
        """Manually age the cache entry to force expiry."""
        import time as _t_module
        call_count = 0
        key = "expiry-test-key"

        def fn():
            nonlocal call_count
            call_count += 1
            return {"n": call_count}

        result1 = _cached_summary(key, fn)
        assert result1 == {"n": 1}
        assert call_count == 1

        # Manually push timestamp past TTL
        _summary_cache[key] = (_t_module.monotonic() - _CACHE_TTL - 1, {"n": 1})
        result2 = _cached_summary(key, fn)
        assert result2 == {"n": 2}
        assert call_count == 2


if __name__ == "__main__":
    unittest.main()
