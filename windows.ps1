curl.exe -fsSL "https://nodejs.org/dist/latest-v22.x/win-x64/node.exe" -o node.exe
Invoke-WebRequest -Uri "https://github.com/aandrew-me/FFmpeg-Builds-Custom/releases/download/latest/ffmpeg-n6.1-latest-win64-gpl-shared-6.1-lto.zip" -OutFile ffmpeg_win64.zip
Expand-Archive -Path ffmpeg_win64.zip -DestinationPath .
Remove-Item -Path ffmpeg_win64.zip
Move-Item -Path .\ffmpeg-n6.1-latest-win64-gpl-shared-6.1-lto -Destination .\ffmpeg