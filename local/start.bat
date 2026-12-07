@echo off
rem 발음 연습기 로컬 서버를 띄운다. 크롬에서 http://localhost:8000 을 열면 된다.
rem 파이썬은 torch, transformers, torchaudio가 깔린 환경이어야 한다. 다른 환경을 쓰려면 아래 경로를 바꾼다.
set PY=C:\Users\admin\kocer_bench\venv_whisper\Scripts\python.exe
if not exist "%PY%" set PY=python
"%PY%" -X utf8 "%~dp0server.py"
pause
