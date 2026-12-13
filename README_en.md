# UWork Enterprise

UWork is a desktop AI workspace for employees. Sign in with WeCom to chat with your organization's UCAS models, work with local files, or assign a task to a specialist.

[简体中文](README.md) · [Development guide](CONTRIBUTING.md)

## Downloads and updates

**[Download UWork Enterprise](https://jas0nxlee.github.io/UWork_Enterprise/)** · [Latest GitHub release](https://github.com/Jas0nxlee/UWork_Enterprise/releases/latest)

The download page lists the latest installers and SHA-256 checksums hosted on Beijing OSS. Anyone can download the files. Sign in with WeCom to use the workspace. Earlier pilot builds require a one-time manual upgrade.

Starting with [2026.12.13](https://github.com/Jas0nxlee/UWork_Enterprise/releases/tag/uwork-v2026.12.13), UWork checks for updates when you enter the workspace and every 15 minutes while running. You can also choose **Settings → About → Check for Updates**. When a new version is available, choose **Download Update** and wait for verification.

| Platform | Installer | After UWork verifies the download |
| --- | --- | --- |
| Mac (Apple Silicon) | DMG | Finish your current task and choose **Restart to Update**. |
| Windows x64 | Offline EXE | Choose **Show Installer**, quit UWork and run the installer. |
| Linux x64 | AppImage | Choose **Show Installer**, quit UWork and move the new file to your applications folder. |

The Mac app uses an ad hoc signature and has no Developer ID signature or notarization. The Windows installer is unsigned. Check the source and SHA-256 and follow your organization's device policy.

## Getting started

1. Open UWork Enterprise, select your organization, and scan the sign-in code with WeCom.
2. Start a task and select an authorized UCAS model in the composer. To work with files, select their working directory. New tasks default to `UWork/project` under your home directory.
3. To use a specialist, open the expert plaza, choose a local preset, and summon it. The six presets cover desktop troubleshooting, application development, workflow automation, mini-program delivery, backend APIs, and software acceptance testing. Online expert discovery is pending development.

## Skills, usage, and files

The internal skill marketplace is in the Skills tab alongside built-in skills. It shows which skills are installed and lets you add others. The Apple Silicon installer includes the skills and supporting tools required by the preset experts.

In Settings, open Internal Models to refresh the authorized model list and inspect requests, token usage, success rate, and cost for a selected period. Find local task outputs in My Files.

On macOS, a normal in-place update uses the existing application data under `~/Library/Application Support/UWork Enterprise/`, including summoned experts, their memory, and user-installed skills. Task outputs stay in the working directory selected for the task.

## New on the main branch

These two settings are available on `main`. The 2026.12.13 installers predate both changes.

- **Settings → About → Download Center** opens the [download page](https://jas0nxlee.github.io/UWork_Enterprise/) for installers and checksums across all supported platforms.
- **Settings → Data & Privacy → Backup & Migration** lets you review older UWork data. Under **Projects and chats from UWork**, choose **Read-only preview** to check chat titles, message counts and attachment status by project. If the project index is missing, select **Choose old data folder** and open `.uwork` or its parent folder. The preview runs locally and leaves the original files untouched. It does not import data.

## Run from source

Use Node.js 24.x (24.15 or later) and npm 11.x (11.17 or later).

```sh
git clone https://github.com/Jas0nxlee/UWork_Enterprise.git
cd UWork_Enterprise
npm ci
npm run electron:dev:dsh
```

See the [enterprise release workflow](docs/uwork-enterprise-release.md) and the [developer guide](CONTRIBUTING.md).

## License

The project uses the [MIT license](LICENSE). Bundled third-party software and skills retain their own notices.
