"""Điểm khởi chạy chính của ứng dụng Web phân tích hành vi khách hàng TMĐT (FastAPI)."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.db import load_orders_data
from backend.router import router as api_router
from backend.session_ctx import (
    SESSION_COOKIE_NAME,
    SESSION_HEADER_NAME,
    generate_session_id,
    is_valid_session_id,
    reset_session_id,
    set_session_id,
)

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BASE_DIR / "frontend"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Nạp trước bộ nhớ đệm dữ liệu đơn hàng khi máy chủ khởi động."""
    load_orders_data(force_refresh=False)
    yield


app = FastAPI(
    title="Hệ thống Phân tích & Dự báo Hành vi Khách hàng TMĐT",
    version="1.0.0",
    lifespan=lifespan,
)


@app.middleware("http")
async def session_isolation_middleware(request: Request, call_next):
    """Cô lập dữ liệu CSV, phân khúc và mô hình huấn luyện lại theo từng phiên trình duyệt."""
    hdr_sid = request.headers.get(SESSION_HEADER_NAME)
    cookie_sid = request.cookies.get(SESSION_COOKIE_NAME)
    if is_valid_session_id(hdr_sid):
        sid = hdr_sid.strip()
        need_cookie = False
    elif is_valid_session_id(cookie_sid):
        sid = cookie_sid.strip()
        need_cookie = False
    else:
        sid = generate_session_id()
        need_cookie = True

    token = set_session_id(sid)
    try:
        response = await call_next(request)
    finally:
        reset_session_id(token)

    path = request.url.path or ""
    if path == "/" or path.endswith(".html"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    elif path.startswith("/static/js/") or path.startswith("/static/css/"):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"

    if need_cookie:
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=sid,
            httponly=True,
            samesite="lax",
            path="/",
            max_age=60 * 60 * 12,
        )
    return response


app.include_router(api_router)
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    """Phục vụ trang giao diện chính SPA."""
    return FileResponse(
        str(FRONTEND_DIR / "index.html"),
        headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
    )


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    host = "0.0.0.0" if os.environ.get("PORT") else "127.0.0.1"
    uvicorn.run("web_app:app", host=host, port=port, reload=False)
