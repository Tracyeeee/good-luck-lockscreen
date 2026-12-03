# Wishly 正式收款部署说明

更新：2026-12-03。以下为部署准备，尚未执行生产切换。ICP备案仍在审核；正式签约申请已提交，等待生效；正式应用创建尚未取得可确认结果，未取得 APPID；服务器尚无正式支付配置和域名证书。现有 `wishly-sandbox` 保持运行。

## 本轮代码

- `NODE_ENV=production` 与 `ALIPAY_ENV=production` 必须一致；生产网关固定为 `https://openapi.alipay.com/gateway.do`。
- 必须提供 HTTPS `PUBLIC_ORIGIN`、绝对路径的持久数据目录和正式配置；缺失或格式错误立即停止启动，不回退到沙箱。
- 默认 `PAYMENTS_ENABLED=0`。关闭开关阻止创建订单、打开收银台；已存在订单仍可验签查单、接收通知和交付已购文件。
- 生产使用 `production.sqlite`、`PR` 订单和独立 Secure Cookie；沙箱继续 `sandbox.sqlite`、`SB` 订单及原 Cookie。数据库绑定环境、应用和卖家身份，身份不符拒绝启动，不把沙箱已付订单导入正式权益。
- 商品仍为图库规范成品 10 分、个性化成品 99 分。价格与已购版本规则不变，页面布局及制作交互不变。

## 配置文件

| 仓库中的非秘密示例 | 服务器位置／用途 |
| --- | --- |
| `server/production.example.json` | `/etc/wishly/alipay-production.json`：正式 APPID、卖家 PID、密钥文件路径 |
| `deploy/production.env.example` | `/etc/wishly/production.env`：运行参数与收款开关 |
| `deploy/wishly-production.service` | `/etc/systemd/system/wishly-production.service`：独立服务 |
| `deploy/nginx-wishly-production.conf` | Nginx 的 wishly.asia HTTPS 反代配置，全部请求交给 Node |

模板含空的应用／卖家编号，不能直接作为可付款配置。正式密钥由商家在服务器私有目录中配置，不发到聊天、仓库或前端。应用运行时仅从指定文件读取；配置和密钥需为服务用户可读、其他用户不可读的普通文件（如属主 wishly，权限 0600；私有目录 0700）。路径必须位于项目目录外，不允许符号链接或内联私钥。

当前 Node SDK 采用公钥模式、PKCS#1 应用私钥和 RSA2，文件要求保留支付宝工具导出的单行原值，不附 PEM 头尾或换行。格式不匹配时由商家使用支付宝官方密钥工具处理，不由 Agent 接收或改写生产私钥。支付宝公钥须属于同一正式应用，不能使用此前聊天中的应用公钥代替。

## 切换顺序

1. 核实支付宝商户签约、正式应用审核与网页支付权限，取得非秘密的正式 APPID 和卖家 PID。确认应用公钥已登记且与服务器私钥对应。
2. ICP通过后安排上海 ECS 的正式域名入口；将 wishly.asia 解析到 47.101.38.171，准备域名有效 HTTPS 证书，并放行 80／443。当前不改 DNS。
3. 将经过验收的发布版本放入 `/opt/wishly/releases/` 并建立 `/opt/wishly/current`；安装依赖。准备 `/var/lib/wishly-production`、其私有原始素材 `assets/` 及服务器配置文件。不要复制沙箱数据库、会话、找回码或订单到生产目录。
4. 以 `PAYMENTS_ENABLED=0` 启动独立生产服务（回环 8788）；确认服务能加载正式配置且不允许创建或继续支付订单。此步骤只验证加载，不表示支付宝权限已验证。
5. 证书文件存在、Node 8788 就绪后，安装 Nginx 配置并先执行 `nginx -t`，成功后再重载。不要将 `art/`、数据库、files/ 或密钥目录设为静态 root。检查首页、制作、购买弹窗、`/payment-return` 和 API 均来自同一正式站点。
6. 确定客服联系方式、退款处理与隐私／保存政策，处理仍可控制的旧公开素材入口。补齐真实沙箱付款与交付验证。
7. 全部条件满足后，将开关设为 `PAYMENTS_ENABLED=1` 并重启生产服务。由商家自愿完成真实小额交易，分别核对 10 分和 99 分的免登录付款、回跳、服务端确认、无水印下载及免费重下。Agent 不代买家付款。

启用前后都应检查签名校验、金额／订单／应用／卖家归属和退款撤权，不以页面回跳参数判定付款成功。不能用模拟网关的测试结果声称生产交易已通过。

## 停止收款、备份及回退

暂停新收款时将开关改为 0 并重启；保留生产配置、数据库和服务，让未决订单继续确认、已购作品继续下载。已打开的支付宝收银台仍可能付款，因此不能仅凭开关将待付订单判为失败。

正式备份命令（在 server 目录运行）：

```sh
node src/backup.mjs /var/lib/wishly-production /var/backups/wishly/production-YYYYMMDD-HHMM production.sqlite
```

备份目录必须尚不存在。确认 COMPLETE.json、数据库完整性和引用文件哈希后再恢复；恢复到新的私有数据目录，保持生产身份，不覆盖沙箱。密钥独立安全备份。回退代码时保留数据和成品；涉及 schema 的回退需先验证兼容性，不能直接让旧版本处理新数据库。当前模板没有自动安装定时备份、证书续期或告警，部署时另行配置。
