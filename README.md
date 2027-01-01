<img src="./resources/icon.png" alt="ytDownloader icon" width="80">

# ytDownloader

A free, open-source GUI video and audio downloader for Windows, macOS, and Linux supporting [hundreds of sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).

[![Flathub downloads](https://img.shields.io/flathub/downloads/io.github.aandrew_me.ytdn?label=Flathub%20downloads)](https://flathub.org/apps/io.github.aandrew_me.ytdn)
[![GitHub downloads](https://img.shields.io/github/downloads/aandrew-me/ytdownloader/total?label=Github%20downloads)](https://github.com/aandrew-me/ytDownloader/releases)
[![Latest release](https://img.shields.io/github/v/release/aandrew-me/ytdownloader?label=latest%20release)](https://github.com/aandrew-me/ytDownloader/releases/latest)
[![Flathub version](https://img.shields.io/flathub/v/io.github.aandrew_me.ytdn)](https://flathub.org/apps/io.github.aandrew_me.ytdn)
[![Snapcraft version](https://img.shields.io/snapcraft/v/ytdownloader/latest/stable)](https://snapcraft.io/ytdownloader)
![Chocolatey version](https://img.shields.io/chocolatey/v/ytdownloader)
![WinGet version](https://img.shields.io/winget/v/aandrew-me.ytDownloader)

## Download

<a href="https://github.com/aandrew-me/ytDownloader/releases/latest/download/YTDownloader_Win.exe"><img src="https://cdn.jsdelivr.net/gh/aandrew-me/badges/win_exe.png" width="200" alt="Download for Windows"></a>
<a href="https://github.com/aandrew-me/ytDownloader/releases/latest/download/YTDownloader_Mac_arm64.dmg"><img src="https://cdn.jsdelivr.net/gh/aandrew-me/badges/download_mac_apple_silicon.png" width="200" alt="Download for macOS (Apple Silicon)"></a>
<a href="https://github.com/aandrew-me/ytDownloader/releases/latest/download/YTDownloader_Mac_x64.dmg"><img src="https://cdn.jsdelivr.net/gh/aandrew-me/badges/download_mac_intel.png" width="200" alt="Download for macOS (Intel)"></a>
<a href="https://github.com/aandrew-me/ytDownloader/releases/latest/download/YTDownloader_Linux.AppImage"><img src="https://cdn.jsdelivr.net/gh/aandrew-me/badges/appimage.png" width="200" alt="Download AppImage for Linux"></a>
<a href="https://flathub.org/apps/io.github.aandrew_me.ytdn"><img src="https://flathub.org/api/badge?svg&locale=en" width="165" alt="Get it on Flathub"></a>
<a href="https://snapcraft.io/ytdownloader"><img src="https://snapcraft.io/static/images/badges/en/snap-store-black.svg" width="180" alt="Get it from the Snap Store"></a>
<a href="https://apps.microsoft.com/detail/9pm2p40txw2s?referrer=appbadge&mode=full" target="_blank" rel="noopener noreferrer"><img src="https://get.microsoft.com/images/en-us%20dark.svg" width="210" alt="Get it from Microsoft Store"></a>
<a href="https://community.chocolatey.org/packages/ytdownloader"><img src="https://github-production-user-asset-6210df.s3.amazonaws.com/66430340/238886537-7b2769fe-bd62-4921-a0eb-edf2eb06216d.png" width="200" alt="Install with Chocolatey"></a>

> Check out [YTDownloader RS](https://github.com/aandrew-me/ytdownloader_rs). It is a native port of ytDownloader, designed for faster startup, lower RAM usage, and a smaller disk footprint.

## Contents

- [Features](#features-)
- [Screenshots](#screenshots)
- [Installation](#installation)
  - [Windows](#windows-)
  - [Linux](#linux-)
  - [macOS](#macos-)
- [Localization](#internationalization-localization-)
- [Building from source](#for-building-or-running-from-source-code)
- [Supporting](#supporting)
- [License](#license)

## Features 🚀

- **Video and audio downloads** from hundreds of sites, including YouTube, Facebook, Instagram, TikTok, and X/Twitter.
- **Format and quality selection** with codec preferences, audio extraction, GIF output, and a compatibility mode for widely supported formats.
- **Batch and playlist downloads** - paste multiple links, download a playlist range, or select individual playlist items.
- **Subscriptions** to automatically check channels and playlists for new uploads, with per-subscription formats and intervals, plus backup and import.
- **Built-in browser** to browse sites and sign in, then download the current page or save its playback using the site's cookies.
- **In-app YouTube search** to find videos without opening a browser.
- **Time ranges, chapter downloads, and subtitles**, including downloading subtitles separately.
- **Batch media compression** with hardware acceleration, quality presets, target file sizes or size percentages, and audio extraction from video.
- **Custom filenames, thumbnail embedding, and additional yt-dlp arguments** for more control over downloads.
- **System or custom proxies**, browser cookies, and Netscape cookie imports.
- **Available on Windows, macOS, and Linux**, with no ads or trackers.

## Screenshots

<img src="https://github.com/user-attachments/assets/1a8fb163-0736-4dd5-8788-30ebd33cf4c5" alt="Main download window with format and quality selection" />

<details>
<summary>More screenshots</summary>
<img src="https://github.com/user-attachments/assets/fb6abaea-3122-4243-953a-fd5a3c6c3cf7" alt="Playlist download selection" />
<img src="https://github.com/user-attachments/assets/3abc14ed-ddec-4a57-abaa-90d5439fa4a4" alt="Batch media compressor" />
<img src="https://github.com/user-attachments/assets/07f9c422-72b8-4d08-8d02-d8fb2666b1a9" alt="In-app YouTube search" />
<img src="https://github.com/user-attachments/assets/accc43cc-b4f1-4ec0-a223-4c701a400551" alt="Available formats list" />
<img src="https://github.com/user-attachments/assets/5ab0e515-ec35-4771-8882-a5a03fc4abe9" alt="Settings window" />
</details>

## Installation

### Windows 🪟

- **Microsoft Store**

  Install from the [Microsoft Store](https://apps.microsoft.com/detail/9pm2p40txw2s).

- **Installer (`exe` / `msi`)**

  Download [YTDownloader_Win.exe](https://github.com/aandrew-me/ytDownloader/releases/latest/download/YTDownloader_Win.exe) or [YTDownloader_Win.msi](https://github.com/aandrew-me/ytDownloader/releases/latest/download/YTDownloader_Win.msi). The `exe` lets you choose a custom install location; the `msi` does not ask for one. For Windows on ARM, use [YTDownloader_Win_arm64.exe](https://github.com/aandrew-me/ytDownloader/releases/latest/download/YTDownloader_Win_arm64.exe).

  > **Note:** Windows Defender may show a popup saying **Windows Protected Your PC**. Click **More info**, then **Run anyway**.

- **Chocolatey**

  Install from [Chocolatey](https://community.chocolatey.org/packages/ytdownloader):

  ```powershell
  choco install ytdownloader
  ```

- **Scoop**

  Install with [Scoop](https://scoop.sh):

  ```powershell
  scoop install https://raw.githubusercontent.com/aandrew-me/ytDownloader/main/ytdownloader.json
  ```

- **WinGet**

  Install with [WinGet](https://github.com/microsoft/winget-cli):

  ```powershell
  winget install aandrew-me.ytDownloader
  ```

### Linux 🐧

Flatpak is recommended. For ARM processors, install from Flathub.

- **Flatpak**

  ```bash
  flatpak install flathub io.github.aandrew_me.ytdn
  ```

- **AppImage**

  The AppImage works on most Linux distros and supports auto-updates. Download it, make it executable, and run it. See [AppImages](https://appimage.org/) for details, and consider [AppImageLauncher](https://github.com/TheAssassin/AppImageLauncher) for system integration.

- **Snapcraft**

  ```bash
  sudo snap install ytdownloader
  ```

### macOS 🍎

- **Download**

  Download [YTDownloader_Mac_arm64.dmg](https://github.com/aandrew-me/ytDownloader/releases/latest/download/YTDownloader_Mac_arm64.dmg) for Apple Silicon or [YTDownloader_Mac_x64.dmg](https://github.com/aandrew-me/ytDownloader/releases/latest/download/YTDownloader_Mac_x64.dmg) for Intel Macs.

- **First launch**

  The app is not signed, so macOS blocks it on first open. Run this in Terminal to clear the quarantine flag:

  ```bash
  sudo xattr -r -d com.apple.quarantine /Applications/YTDownloader.app
  ```

- **yt-dlp**

  Install `yt-dlp` with [Homebrew](https://brew.sh/):

  ```bash
  brew install yt-dlp
  ```

## Internationalization (Localization) 🌍

Translations into other languages are welcome. To update an existing translation or add a new language, submit a pull request with changes to the language files in the `translations/` directory. Include updates to `translations/en.json` for any new translation keys and ensure all language files contain the same keys (`node tests/translations-check.js` validates parity).

### Available languages ✅

Arabic, Basque, Bengali, Chinese (Simplified), Chinese (Traditional), English, Finnish, French, German, Greek, Hindi, Hungarian, Italian, Japanese, Nepali, Persian, Polish, Portuguese (Brazil), Portuguese (Portugal), Russian, Spanish, Turkish, Ukrainian, Vietnamese.

<details>
<summary>Contributors</summary>

Thanks to [nxjosephofficial](https://github.com/nxjosephofficial), [LINUX-SAUNA](https://t.me/linuxsauna), [Proxycon](https://github.com/proxycon), [albanobattistella](https://github.com/albanobattistella), [TheBlueQuasar](https://github.com/TheBlueQuasar), [MrQuerter](https://github.com/MrQuerter), [KotoWhiskas](https://github.com/KotoWhiskas), [André](https://github.com/andre1828), [haggen88](https://github.com/haggen88), [XfedeX](https://github.com/XfedeX), [Jok3r](https://github.com/th3knv), [TitouanReal](https://github.com/TitouanReal), [soredake](https://github.com/soredake), [yoi](https://github.com/thiennguyenqn), [HowlingWerewolf](https://github.com/HowlingWerewolf), [Kum](https://github.com/kum4423), [Mohammed Bakry](https://crowdin.com/profile/m7md_b4kry), [Huang Bingfeng](https://github.com/jackiotyu), [Abhinav](https://github.com/abhixdd), [CodWiz](https://github.com/C0dwiz), [Bovirus](https://github.com/bovirus) and others for helping.

</details>

## For building or running from source code

[Node.js](https://nodejs.org/) (with npm) needs to be installed.

```bash
git clone https://github.com/aandrew-me/ytDownloader.git
cd ytDownloader
npm install
```

To run with [Electron](https://www.electronjs.org/):

```bash
npm start
```

You need FFmpeg in the project's `ffmpeg/bin` directory. If you don't need to build for an ARM processor, run the provided script for your platform (`./linux.sh`, `./mac.sh`, or `.\windows.ps1` in PowerShell); it downloads FFmpeg into `ffmpeg/bin`. Otherwise, download an FFmpeg build from [yt-dlp/FFmpeg-Builds](https://github.com/yt-dlp/FFmpeg-Builds/releases) for Windows/Linux or [osxexperts](http://www.osxexperts.net/) for macOS (not tested), and place the binaries under `ffmpeg/bin`.

To build for Linux (packages are specified in `package.json`, output goes to the **release** folder):

```bash
npm run linux
```

To build for Windows:

```bash
npm run windows
```

To build for macOS:

```bash
npm run mac
```

If you only want to build one format, for example a Linux AppImage:

```bash
npx electron-builder -l appimage
```

### Used technologies

- [yt-dlp](https://github.com/yt-dlp/yt-dlp)
- [Electron](https://www.electronjs.org/)
- [FFmpeg](https://ffmpeg.org/)
- [Node.js](https://nodejs.org/en/)
- [Flaticon](https://www.flaticon.com/)

## Supporting

You can support by donating [here](https://support-andrew.netlify.app/).

## License

This project is licensed under the [GPL-3.0 License](./LICENSE).
