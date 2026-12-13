# UWork Enterprise

UWork is a desktop AI workspace for employees. Sign in with WeCom to chat with your organization's UCAS models, work with local files, or assign a task to a specialist.

[简体中文](README.md) · [Development guide](CONTRIBUTING.md)

## Downloads and updates

Visit the [UWork Enterprise download page](https://jas0nxlee.github.io/UWork_Enterprise/) for the latest Apple Silicon DMG, Windows x64 offline installer or Linux x64 AppImage. Installers and checksums come directly from Beijing OSS. The [GitHub release](https://github.com/Jas0nxlee/UWork_Enterprise/releases/latest) also hosts these files. WeCom sign-in is required to use the workspace.

Starting with 2026.12.13, the app checks for updates after sign-in and every 15 minutes while running. Choose Download Update and wait for verification. On macOS choose Restart to Update. On Windows and Linux choose Show Installer, quit UWork and install manually. Earlier pilot builds require a one-time manual upgrade.

The Mac app uses an ad hoc signature and has no Developer ID signature or notarization. The Windows installer is unsigned. Check the source and SHA-256 and follow your organization's device policy.

## Getting started

1. Open UWork Enterprise, select your organization, and scan the sign-in code with WeCom.
2. Start a task and select an authorized UCAS model in the composer. To work with files, select their working directory. New tasks default to `UWork/project` under your home directory.
3. To use a specialist, open the expert plaza, choose a local preset, and summon it. The six presets cover desktop troubleshooting, application development, workflow automation, mini-program delivery, backend APIs, and software acceptance testing. Online expert discovery is pending development.

## Skills, usage, and files

The internal skill marketplace is in the Skills tab alongside built-in skills. It shows which skills are installed and lets you add others. The Apple Silicon installer includes the skills and supporting tools required by the preset experts.

In Settings, open Internal Models to refresh the authorized model list and inspect requests, token usage, success rate, and cost for a selected period. Find local task outputs in My Files.

On macOS, a normal in-place update uses the existing application data under `~/Library/Application Support/UWork Enterprise/`, including summoned experts, their memory, and user-installed skills. Task outputs stay in the working directory selected for the task.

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
