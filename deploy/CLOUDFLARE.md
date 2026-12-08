# Wishly：现有 ECS + Cloudflare 入口

2026-12-08：保留上海 ECS `47.101.38.171` 上的 Node、Chromium、生产数据库和私有素材，通过 Cloudflare Tunnel 连接网站公开入口。不把本地 SQLite 或私有成品迁移到 GitHub Pages，也不把支付宝生产私钥交给 Cloudflare。

域名 DNS 切换已完成，Cloudflare Zone 为 active，Tunnel 为 healthy，公网 HTTPS 首页已返回 200。生产收款已开启；真实付款与交付仍待买家完成验证。上海后端的备案义务没有因为代理入口而消失，备案申请继续办理。后续应根据接入商实际要求调整架构。

## 实际配置

- Cloudflare 账户：`aa4abf4881823a42d67b7a724bcfac2c`。
- 免费 Zone：`d9ae92d7ad21e686cfe4782a7beba439`，域名 `wishly.asia`。
- 已生效的权威 DNS：`dan.ns.cloudflare.com`、`wren.ns.cloudflare.com`。
- Tunnel：`07a59d92-f6b8-4f8d-b069-15e25320bc65`，名称 `wishly-production`。
- 根域名为代理 CNAME，指向上述 Tunnel 的 `.cfargotunnel.com` 地址。
- 仅匹配 `wishly.asia`，转发至 `http://127.0.0.1:8789`，其他主机返回 404。
- Nginx 8789 只绑定回环地址，转发到现有 `127.0.0.1:8788` 生产应用。正式 Cookie、同源验证、私有下载授权继续由应用处理。
- `X-Real-IP` 只从本机连接程序传入的 Cloudflare 客户端地址读取，由 Nginx 覆盖后传给应用；8789 不对公网开放。
- 边缘开启 HTTPS 跳转，最低 TLS 1.2。保留 ACME 验证路径供源站证书续期使用。
- Universal SSL 证书为 active，包含 `wishly.asia` 与 `*.wishly.asia`；备份证书为 backup_issued。
- `cloudflared` 版本 2026.12.0，官方二进制 SHA256：`55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef`。
- `wishly-cloudflare.service` 已启动并设置开机启动。专用无登录用户 `wishly-tunnel`，权限不包含支付宝密钥目录。Tunnel token 存在 `/etc/wishly-cloudflare/token`，目录 0700、文件 0600，不放入仓库。

域名修改前已核对阿里云解析列表：只有 `@ A 47.101.38.171` 一条记录，TTL 600，没有其他邮件记录需要迁移。权威 DNS 切换前，原阿里云解析不受 Cloudflare 待生效配置影响。

## 验收和收款

已经通过：Nginx 配置检查、连接程序校验、四条 Tunnel 连接、普通成品 10 分与个性化成品 99 分的服务端制图、未购买禁止下载、私有路径不可读取。公网首页与付款返回页均为 200，实际生产 API 使用 Secure、HttpOnly Cookie 和 no-store 响应。浏览器实际制作与普通购买弹窗已核验，390×844 视口中的预览可读取且无横向溢出；个性化购买弹窗显示 ¥0.99，正式付款按钮可用。

已先执行生产备份，再设置 `PAYMENTS_ENABLED=1` 并重启生产服务。正式 APPID `2021007130697167`、商户 PID `2088232269609845` 的 SDK 验签查单已通过；公网可创建正式订单并生成支付宝网站支付签名表单。通知地址为 `https://wishly.asia/api/alipay/notify`，返回地址为 `https://wishly.asia/payment-return?order=PR…`。表单地址需 URL 解码后比较，不能用原始字符串搜索误判通知地址缺失。

验收没有提交买家付款。未提交收银台的测试订单保持真实状态：支付宝暂未查到交易时返回待确认，超过 15 分钟后按现有签名查单结果关闭，不能伪造为已付或直接改数据库。仍需买家分别完成 ¥0.10 与 ¥0.99 真实付款，再核验支付通知、付款回跳、无水印下载及免费重下。仅生成签名表单不表示真实交易通过。

Cloudflare 国际链路可能影响中国内地访问速度；Tunnel 健康不等于所有用户网络都能稳定访问。不能把该方案描述为海外托管或已完成备案。

## 运维与回退

使用 `systemctl status wishly-cloudflare wishly-production nginx` 检查三个服务。Tunnel 的凭据可在 Cloudflare 账户中轮换，不在日志、聊天或工单中展示。生产应用及备份配置保持原状。

只暂停新收款时将生产环境开关设为 0，不停掉已有订单查询和已购下载。连接程序需要更新时，从 Cloudflare 官方来源下载并校验后替换二进制，再重启该服务。

域名切换后，改回阿里云原 DNS 服务器可以恢复原解析管理，但原上海公网入口仍受备案状态影响，不能把它当成即时可用的公开站点回退。备案通过且源站正式反代验收后，才可将域名恢复直连。保留旧 DNS 记录、源站证书和预上线 Nginx 配置。
