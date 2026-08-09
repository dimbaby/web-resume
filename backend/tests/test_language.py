from backend.app.language import detect_resume_language
from backend.app.schemas import ResumeDocument
from backend.app import db


def test_detects_english_resume_with_a_chinese_company_name() -> None:
    text = """
    EXPERIENCE
    京东物流 | Data Science Intern
    Built a demand forecasting pipeline and evaluated model stability.
    EDUCATION
    University of Example | Master of Science in Statistics
    """

    assert detect_resume_language(text) == "en"


def test_detects_chinese_resume_with_technical_english_terms() -> None:
    text = """
    项目经历
    风险评分卡建模
    使用 Logistic Regression、WOE、IV 和 LightGBM 完成信用风险建模，
    并使用 AUC、KS 和 PSI 评估模型区分度与稳定性。
    """

    assert detect_resume_language(text) == "zh"


def test_legacy_document_without_language_is_inferred_from_content() -> None:
    now = db.utcnow()
    document = ResumeDocument.model_validate(
        {
            "id": "legacy-english",
            "title": "English resume",
            "sections": [
                {
                    "id": "experience",
                    "kind": "experience",
                    "title": "Experience",
                    "items": [
                        {
                            "id": "internship",
                            "title": [{"text": "Data Science Intern"}],
                            "subtitle": [{"text": "Example Analytics"}],
                            "date": "2025",
                            "bullets": [
                                {
                                    "id": "result",
                                    "content": [
                                        {
                                            "text": "Built a reproducible forecasting pipeline."
                                        }
                                    ],
                                }
                            ],
                        }
                    ],
                }
            ],
            "created_at": now,
            "updated_at": now,
        }
    )

    assert document.language == "en"
