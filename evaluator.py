"""
evaluator.py — Strict technical answer evaluator.

Replaces: langchain-openai (ChatOpenAI), langchain-core (SystemMessage, HumanMessage)
Uses instead: openrouter.call_llm() via httpx
"""

import re
from fastapi import HTTPException
from openrouter import call_llm_async, FAST_MODEL


async def evaluate_answer(topic: str, question: str, answer: str) -> tuple[int, list[str], str]:
    """
    Score a student's interview answer using Claude Haiku.

    Returns:
        (score: int 0-10, feedback: list[str], correct_answer: str)

    Raises:
        HTTPException 502 if the AI call fails.
    """
    if not answer or len(answer.split()) < 2:
        return 0, ["The answer was too short to evaluate."], "N/A"

    system_prompt = f"""You are a professional and highly strict technical interviewer evaluating a mock interview for {topic}.

EVALUATION RULES:
1. If the answer is irrelevant, contains "I don't know", "can't remember", or is factually incorrect, give a Score of 0.
2. Do NOT provide encouraging or supportive filler.
3. Be clinical and accurate. Only award marks for technically precise and correct factual information.
4. If the student lacks the core answer, do not give "effort" points."""

    user_prompt = (
        f"Question: {question}\n"
        f"Answer: {answer}\n"
        f"Format:\n"
        f"Score: X/10\n"
        f"Feedback: [one clinical sentence]\n"
        f"Correct Answer: [precise technical explanation]"
    )

    try:
        content = await call_llm_async(
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user",   "content": user_prompt},
            ],
            model=FAST_MODEL,
            max_tokens=100,
            temperature=0.1,
        )

        score_match   = re.search(r"Score:\s*(\d+)",          content)
        feedback_match = re.search(r"Feedback:\s*(.*)",         content)
        correct_match  = re.search(r"Correct Answer:\s*(.*)",   content, re.DOTALL)

        score          = int(score_match.group(1))         if score_match   else 5
        feedback       = [feedback_match.group(1).strip()] if feedback_match else ["No feedback available."]
        correct_answer = correct_match.group(1).strip()    if correct_match  else "N/A"

        return score, feedback, correct_answer

    except Exception as e:
        print(f"[Evaluator] AI call failed: {e}")
        raise HTTPException(status_code=502, detail=f"AI evaluation service unavailable: {str(e)}")
