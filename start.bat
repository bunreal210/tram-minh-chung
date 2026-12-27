@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "dist\index.html" (
  echo Đang build giao diện lần đầu...
  call npm run build
)
echo Khởi động Trạm Minh Chứng (TMC) — YouthProof...
node server\index.js
pause
