"""Test collection must never resolve the signed-in user's desktop library."""
import os
import tempfile

os.environ["RESUME_DATA_DIR"] = tempfile.mkdtemp(prefix="web-resume-pytest-")
os.environ.pop("WEBRESUME_SHARED", None)
