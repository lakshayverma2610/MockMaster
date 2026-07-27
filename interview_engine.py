"""
interview_engine.py — RAG-based interview question generator.

Replaces: langchain-core (ChatPromptTemplate, StrOutputParser, RunnableParallel),
          langchain-openai (ChatOpenAI)

Uses instead:
  - vector_store.similarity_search() → retrieve relevant PDF chunks
  - openrouter.call_llm()            → generate the question via httpx
"""

from vector_store import similarity_search
from openrouter import call_llm_async, FAST_MODEL


async def ask_question(
    topic: str,
    difficulty: str = "medium",
    perspective: str = "ask for a concise technical explanation",
    instruction: str = "Ask a standard technical question.",
    asked_questions: list[str] = None,
    filter_metadata: dict = None,
) -> dict:
    """
    Generate one interview question grounded in the uploaded study materials.

    Returns:
        {"answer": "<the question>", "context": [<retrieved chunks>]}
    """
    asked_questions = asked_questions or []

    # ── Step 1: Retrieve relevant chunks from pgvector ─────────────────────────
    context_chunks = similarity_search(topic, k=2, filter_metadata=filter_metadata)
    context_text   = "\n\n".join(context_chunks) if context_chunks else ""

    # ── Step 2: Build the prompt (replaces ChatPromptTemplate) ─────────────────
    excluded = "\n".join(f"- {q}" for q in asked_questions) or "None"

    prompt = f"""You are a professional university examiner conducting a technical oral exam on {topic}.

SYSTEM INSTRUCTIONS:
1. PRIORITIZE: Use the provided NOTES to ask your ONE concise, one-liner question.
2. FALLBACK: If the provided NOTES are insufficient or empty, use your professional general knowledge to ask a high-quality technical question on the TOPIC.
3. STYLE: The question must be {difficulty} level.
4. PERSPECTIVE: {perspective}
5. INSTRUCTION: {instruction}

6. MANDATORY - DO NOT REPEAT: Review the EXCLUDED_QUESTIONS list below. Do NOT ask any question that has already been asked or is a rephrasing of an excluded question.

7. CRITICAL - NO META-TALK: Never mention that you are using notes, that notes are missing, or that you are using your own knowledge. Do NOT say "Based on the notes..." or "I don't have notes for this...". Just ask the question directly.

EXCLUDED_QUESTIONS:
{excluded}

NOTES: {context_text}
TOPIC: {topic}

Question (Strict One-Liner):"""

    # ── Step 3: Call LLM (replaces prompt | llm | StrOutputParser()) ───────────
    answer = await call_llm_async(
        messages=[{"role": "user", "content": prompt}],
        model=FAST_MODEL,
        max_tokens=60,
        temperature=0.1,
    )
    answer = answer.strip()

    return {"answer": answer, "context": context_chunks}
