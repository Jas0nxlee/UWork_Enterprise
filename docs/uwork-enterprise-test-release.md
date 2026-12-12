# UWork 企业版内测更新

当前范围为一台 Apple Silicon Mac、一个 GitHub 草稿和北京私有 OSS 测试目录。只在内测构建上启用。没有配置接收公钥或没有有效授权文件时，自动检查、手动检查和缓存安装都关闭。正式版分发还需 Developer ID 签名、公证、企业授权服务和回退验收。

## 发布顺序

1. 企业仓库 main 分支的 package.json 版本变化会触发 UWork enterprise test release。也可从 Actions 选择 main 手动运行。构建版本使用年、月、日三段数字。
2. macOS ARM64 运行器在干净目录完成测试、构建、临时签名和镜像校验。只创建草稿，并核对 GitHub 返回的安装包 SHA-256 与大小。工作流不会发布正式版本或推送版本标签。
3. 独立任务重新下载指定提交的草稿，由 GitHub OIDC 换取阿里云短时身份，上传并回读镜像，校验成功后写入清单。对象名由版本和镜像 SHA-256 构成。同一版本的不同内容不会覆盖同一路径。
4. 测试机通过已认证的 GitHub CLI 获取加密邀请，核对草稿和提交后授权。应用登录后自动检查并下载，保留安装确认和运行中任务提醒。安装前会复核下载内容、源和目标的应用标识、版本、架构与代码签名完整性。
5. 临时链接最长 40 分钟，若 STS 身份先到期则提前失效。工作流支持在同一提交上通过 draft_id 重新复制并签发邀请。草稿不提供面向普通客户端的公开更新源。

## 权限与配置

Actions 仓库变量如下。

| 变量 | 用途 |
| --- | --- |
| UWORK_OSS_BUCKET | 私有桶，与客户端允许的主机一致 |
| UWORK_OSS_REGION | cn-beijing |
| UWORK_OSS_ENDPOINT | https://oss-cn-beijing.aliyuncs.com |
| UWORK_OSS_PREFIX | uwork-enterprise/test/ |
| UWORK_ALIYUN_OIDC_PROVIDER_ARN | GitHub OIDC 身份提供商 |
| UWORK_ALIYUN_ROLE_ARN | 只可在指定前缀执行 oss:GetObject 和 oss:PutObject 的角色 |
| UWORK_TEST_RECIPIENT | 测试机 RSA 3072 位公钥，SPKI DER 的 Base64 编码 |

RAM 信任策略严格匹配签发方、受众和 main 分支的实际 subject。GitHub 的不可变 subject 包含组织和仓库的数字 ID。切换分支、使用环境或改变 subject 模板后需核对授权。主分支上的工作流能申请这个身份，应审查其修改。无需在 GitHub 或客户端保存阿里云 AccessKey。切勿上传私钥、解密后的邀请或含查询参数的下载链接。

## 单机验证

在可信 Mac 的私有临时目录生成本轮接收密钥。上传公钥后，先用同一公钥构建引导版，再构建目标版本。在已准备好依赖与 DSH 的干净检出中执行以下命令。

~~~bash
umask 077
pilot=$(mktemp -d)
openssl genrsa -out "$pilot/recipient.pem" 3072
export UWORK_TEST_RECIPIENT=$(openssl rsa -in "$pilot/recipient.pem" -pubout -outform DER | openssl base64 -A)
printf '%s' "$UWORK_TEST_RECIPIENT" | gh variable set UWORK_TEST_RECIPIENT -R Jas0nxlee/UWork_Enterprise
npm run compile:electron
npm run build
bash scripts/uwork-test/package.sh "$pilot/bootstrap" --bootstrap
~~~

备份旧应用和数据后安装引导版。对照 Actions 的草稿数字 ID 和已审核的完整提交 SHA，将邀请装入该测试机的企业版目录。签发时的私钥只在这台测试机使用。更换公钥时需要重新构建引导版。

~~~bash
profile="$HOME/Library/Application Support/UWork Enterprise"
node scripts/uwork-test/enroll.cjs "$draft_id" "$commit_sha" "$pilot/recipient.pem" "$profile"
~~~

登录后确认应用只访问测试桶对应版本目录。检查下载记录与 GitHub 资产摘要一致，确认安装后核对应用版本、代码签名、任务和专家。完成本轮验证后删除本轮私钥和授权文件。过期、禁用、下载失败或验证失败均不能回落到原产品更新地址。

## 数据与回退

- 历史无归属数据库保留在原位置。员工重新登录后按已验证的组织 ID 与用户 ID 开独立目录。不要把旧库自动交给第一个登录者。
- 显式选择的共享文件夹仍使用操作系统权限。相同系统用户能直接读写同一组文件，强隔离应使用独立系统用户。
- 升级失败时先退出应用，保留当前数据及安装日志。回退到已备份的同一标识、同一架构的应用副本，重新检查签名与版本，再以隔离的测试账号验证。回退到未做隔离的旧版时，只能在受控单用户环境使用。不要将新目录合并到旧库。
- 扩大分发前，改由企业服务在登录后根据发布环和员工权限动态签发短链接，使用受控发布签名、Developer ID 及公证。客户端继续验证版本和制品，不携带 GitHub 或 OSS 的发布权限。

参考 [GitHub Releases API](https://docs.github.com/en/rest/releases/releases#list-releases)、[GitHub OIDC 声明](https://docs.github.com/en/actions/reference/security/oidc)、[阿里云 OIDC 凭证动作](https://github.com/aliyun/configure-aliyun-credentials-action) 和 [OSS V4 预签名 URL](https://help.aliyun.com/zh/oss/developer-reference/add-signatures-to-urls)。
