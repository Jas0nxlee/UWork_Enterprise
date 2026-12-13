# UWork 企业版

UWork 是面向企业员工的桌面 AI 工作台。用企业微信登录后，可以选择组织授权的 UCAS 模型，针对本地文件提问，或把开发、排障和验收任务交给预置专家。

[English](README_en.md) · [开发与打包](CONTRIBUTING_zh.md)

## 安装和更新

**[下载 UWork 企业版](https://jas0nxlee.github.io/UWork_Enterprise/)** · [GitHub 正式版](https://github.com/Jas0nxlee/UWork_Enterprise/releases/latest)

下载页随正式版更新，安装包和 SHA-256 校验文件从北京 OSS 直接下载。下载无需登录，进入工作台需用企业微信扫码。使用早期内测版的员工需先手动覆盖安装一次。

从 [2026.12.13](https://github.com/Jas0nxlee/UWork_Enterprise/releases/tag/uwork-v2026.12.13) 起，UWork 进入工作台后会检查更新，运行期间每 15 分钟检查一次。也可以在「设置 → 关于」中点击「检查更新」。发现新版后，点击「下载更新」，等待校验完成。

| 电脑系统 | 安装包 | 应用内下载并校验后 |
| --- | --- | --- |
| Mac（Apple Silicon） | DMG | 完成当前任务，点击「重启完成更新」。 |
| Windows x64 | 离线 EXE | 点击「显示安装包」，退出 UWork 后运行安装程序。 |
| Linux x64 | AppImage | 点击「显示安装包」，退出 UWork 后将新文件移至常用应用目录。 |

Mac 版使用本地临时签名，尚无 Apple Developer ID 签名及公证。Windows 安装包没有 Authenticode 签名。首次运行可能出现系统提示。请先核对安装包来源和 SHA-256，遵循所在组织的设备管理要求。

## 第一次使用

1. 打开 UWork 企业版，选择所属组织，用企业微信扫码登录。
2. 在「新建任务」的输入框右下角选择 UCAS 模型，输入问题。可用模型由当前账号的授权决定。
3. 处理本地文件时，在输入框上方选择工作目录。新任务的默认目录是用户主目录下的 `UWork/project`。
4. 需要专门的工作流程时，打开「专家广场 → 本地预置」，选择专家并点击「召唤」。例如，「软件验收专家」可以根据需求整理验收用例。

## 专家、技能与用量

| 在哪里 | 可以做什么 |
| --- | --- |
| 专家广场 → 本地预置 | 召唤电脑排障、应用开发、流程自动化、小程序、接口与后端、软件验收等专家。「联网获取」页签目前待开发。 |
| 套件·技能·连接器 → 技能 → 内部技能市场 | 浏览组织提供的技能，查看安装状态，按需安装。Apple Silicon 安装包已包含预置专家所需的技能和配套运行工具。 |
| 设置 → 内部模型 | 查看或刷新授权模型，按时间范围查询请求数、Token 用量、成功率及费用。 |
| 我的文件 → 本地产物 | 查看任务生成的本地文件。 |

普通覆盖安装会沿用应用的用户数据。在 macOS 上，已召唤的专家、专家记忆和自行安装的技能位于 `~/Library/Application Support/UWork Enterprise/`。任务生成的文件保存在执行任务时选定的工作目录。

## 主线新增功能

以下两个入口已加入 `main`，尚未包含在 2026.12.13 正式版安装包中。

- **设置 → 关于 → 下载中心**　直接打开[企业版下载页](https://jas0nxlee.github.io/UWork_Enterprise/)，可获取其他平台的安装包和校验文件。
- **设置 → 数据与隐私 → 备份与迁移**　在「旧版 UWork 项目与会话」中点击「只读预览」，按项目核对会话标题、消息数量和附件状态。若未找到项目索引，点击「选择旧版数据目录」，选择 `.uwork` 文件夹或其上级目录。预览仅在本机运行，不会导入数据或修改旧版文件。

## 从源码启动

开发环境需要 Node.js 24.15 或更高的 24.x 版本，以及 npm 11.17 或更高的 11.x 版本。首次启动会准备桌面运行时。

```sh
git clone https://github.com/Jas0nxlee/UWork_Enterprise.git
cd UWork_Enterprise
npm ci
npm run electron:dev:dsh
```

企业版使用[三平台发布流程](docs/uwork-enterprise-release.md)。开发环境和运行时构建要求见[开发指南](CONTRIBUTING_zh.md)。

## 许可证

项目采用 [MIT 许可证](LICENSE)。第三方组件和随包分发的技能保留各自的许可声明。
