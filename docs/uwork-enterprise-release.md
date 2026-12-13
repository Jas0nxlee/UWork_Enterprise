# UWork 企业版三平台发布

给员工发送 [UWork 企业版下载页](https://jas0nxlee.github.io/UWork_Enterprise/)。这个地址保持不变。网页由 GitHub Pages 提供，三种安装包和校验文件均从北京 OSS 下载。

一次发版会生成一个公开的 [GitHub Release](https://github.com/Jas0nxlee/UWork_Enterprise/releases/latest)。GitHub 确认全部安装包及其 SHA-256 后，同一批文件同步至北京 OSS。应用从 [latest.json](https://uwork-enterprise-updates-bj.oss-cn-beijing.aliyuncs.com/uwork-enterprise/releases/latest.json) 发现更新，下载时无需登录 GitHub、交换邀请或续期。

## 员工如何更新

| 运行环境 | 文件 | 下载并校验后的操作 |
| --- | --- | --- |
| Mac Apple Silicon | mac-arm64.dmg | 完成当前任务，点击「重启完成更新」。安装前再次检查摘要、应用标识、架构、版本和本地签名。 |
| Windows x64 | win-x64.exe | 点击「显示安装包」，退出 UWork，运行文件夹中的离线安装程序。 |
| Linux x64 | linux-x64.AppImage | 点击「显示安装包」，退出 UWork，把 AppImage 移至常用应用目录后运行。 |

- 从 2026.12.13 起，已安装的应用进入工作台约 5 秒后检查，此后每 15 分钟检查一次。休眠、断网或系统限流会推迟检查，恢复后会补查。也可在设置中手动检查。
- 发现新版时只显示提示。点击「下载更新」才获取安装包。下载后校验大小与 SHA-256。应用重启后重新校验当前版本的缓存文件，通过后才可继续安装。企业配置关闭更新时，自动、手动检查及安装均停用。
- 原内测版只识别内测邀请，首次升级要覆盖安装一次。保留旧数据。不要把没有明确归属的旧账号数据并入新员工目录。
- Mac 包只有本地 ad-hoc 签名，没有 Developer ID 签名及公证。Windows 安装程序没有 Authenticode 签名。请核对来源、摘要及设备管理要求。遇到系统安全警告时，请参阅 [Apple 安全打开应用说明](https://support.apple.com/zh-cn/102445) 或联系管理员。
- 公开下载与工作台登录相互独立。应用继续使用企业微信验证员工，版本检查和下载不发送员工令牌、Cookie、用户编号或模型密钥。

## 维护者如何发布

1. 更新根目录 package.json 和 package-lock.json 中的版本。使用合法的年.月.日，不补零，且大于已发布版本。可在 scripts/uwork-release/notes.json 填写相同版本的中英文更新说明。版本不匹配时不显示旧说明。
2. 合并到企业仓库 main 后，[UWork enterprise release](../.github/workflows/uwork-release.yml) 比较此次推送前后的版本，并行构建三端。手动发版从 [Actions](https://github.com/Jas0nxlee/UWork_Enterprise/actions/workflows/uwork-release.yml) 选择 main，保持 sync_only 和 page_only 都关闭。使用新版本号，已公开的版本不会被覆盖。
3. 每个平台使用原生运行器验证运行时、应用编译、关键测试与包内容。全部成功后汇总到同一草稿。必须恰好包含 3 个安装包及 3 个同名 .sha256 文件，上传后的 GitHub 文件大小和摘要也须一致。正式标签为 uwork-v 加版本号。
4. 从正式版重新下载全部 6 个文件，按 GitHub 提供的摘要逐一检查。使用 GitHub OIDC 获取阿里云临时上传凭据。安装包路径为发布目录下的「版本号/文件名」。对版本文件使用禁止覆盖写入，再通过匿名 HTTPS 下载验证内容。
5. 所有文件验证成功后，发布进程最后写入 latest.json 并匿名回读。清单包含提交、版本、三个平台的文件名、大小及摘要。客户端使用随应用发布的 Ed25519 公钥验证清单，只接受固定 OSS 主机和规范文件名。该校验独立于操作系统的应用签名。
6. download-page 任务校验清单签名，对照 GitHub 最新正式版的提交和六个文件的大小及摘要，匿名检查三个安装包和校验文件，再生成独立网页。它只写入 uwork-enterprise/releases/index.html，沿用现有 OSS 权限，读回完全相同的文件后才交给 GitHub Pages。网页没有运行时脚本，也不需要跨域读取清单。
7. pages 任务在部署前再次核对清单，防止旧任务覆盖新页面。部署后会对比公开页面与 OSS 副本的 SHA-256。检查 [固定地址](https://jas0nxlee.github.io/UWork_Enterprise/) 是否显示当前版本。浏览器或边缘缓存可能会短暂显示上一版。

### 补传和恢复

- 某平台构建失败时，检查相应运行器的日志并重新执行失败任务。若需改代码，在当前版本尚未正式发布的前提下，可在 main 上重新手动构建。
- 如果 GitHub 已发布但上传中断，在 main 上选择 sync_only。工作流核实标签对应当前提交或其祖先，版本号须相同。补传会回读原 GitHub 文件并核对已存在的 OSS 对象。不同内容不能覆盖同一版本。未传齐时保留此前的有效清单。
- 如果仅需调整网页或重试网页部署，在 main 上只勾选 page_only。该模式跳过三端构建、GitHub Release 发布和清单写入，不读取清单签名私钥。版本号、GitHub 正式版和已签名清单必须一致。页面验证不通过时，修复后再刷新，无需覆盖安装包。恢复旧版布局可还原模板后执行同一步骤。
- 不用旧版号覆盖新版。需要恢复应用行为时，基于已知可用的代码发布新版本。单机紧急回退前，先退出应用，备份员工数据，再校验同一产品、同一架构的旧包。不要回退到没有员工隔离的共享环境。
- 下载故障优先检查匿名读取、对象路径、文件大小和摘要。OIDC 失败先核实 RAM 信任策略的 sts:AssumeRole、仓库实际 subject 和 main 分支，再检查 OSS 目录权限。

## 配置与边界

| GitHub Actions 配置 | 用途 |
| --- | --- |
| UWORK_OSS_BUCKET | uwork-enterprise-updates-bj |
| UWORK_OSS_REGION | cn-beijing |
| UWORK_OSS_ENDPOINT | https://oss-cn-beijing.aliyuncs.com |
| UWORK_OSS_PREFIX | uwork-enterprise/releases/ |
| UWORK_ALIYUN_OIDC_PROVIDER_ARN、UWORK_ALIYUN_ROLE_ARN | 专用 OIDC 提供商和上传角色。仅发布流程使用。 |
| UWORK_MANIFEST_PRIVATE_KEY | 单独保存在 Actions Secret。仅用于签署清单。禁止写入客户端、日志、公开文件或普通变量。 |

桶 ACL 维持私有。Bucket Policy 只允许匿名读取指定的 latest.json、安装包及 .sha256。匿名访问不能列出桶、上传或删除文件。历史 test/ 目录仍私有。公开下载会产生 [OSS 外网流量费用](https://help.aliyun.com/zh/oss/traffic-fees)。

[OSS 默认域名](https://help.aliyun.com/zh/oss/user-guide/hosting-static-websites)会强制下载 HTML。网页副本保留在 OSS，员工使用开启 HTTPS 的 GitHub Pages 入口。仓库 Settings → Pages 的发布源应保持为 [GitHub Actions](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。只有 pages 任务拥有 Pages 写权限，站点产物仅含 index.html。

不向应用分发阿里云 AccessKey。清单校验公钥和支持的平台在 [releaseChannel.json](../src/main/uwork/releaseChannel.json)。不要直接替换现有密钥，旧版应用需要先通过旧密钥验证兼容更新。若密钥丢失，需用受信任的独立渠道重新分发。审查可以修改 main 和工作流的人员权限。

参考 [OSS 权限说明](https://help.aliyun.com/zh/oss/user-guide/block-public-access/)、[禁止覆盖同名对象](https://help.aliyun.com/zh/oss/developer-reference/putobject)、[GitHub OIDC](https://docs.github.com/en/actions/reference/security/oidc) 和 [GitHub 版本管理](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)。
