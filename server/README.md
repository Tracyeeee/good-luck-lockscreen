# Wishly · 原页面购买与私有下载服务

当前提供原网站页面、免登录访客购买、可选注册登录、私有作品版本、按张订单、支付宝沙箱、带水印素材预览和限时下载。不是正式收银台，启动器拒绝 NODE_ENV=production。

访客用一年有效的 HttpOnly Cookie 识别；创建会话不要求账号。登录／注册后事务化合并当前访客的作品、订单、购买授权与下载凭证，并撤销旧访客会话。清理 Cookie 或换设备后，访客无法仅凭订单号找回；账户用于可选的跨设备保存。

## 启动

需要 Node.js 24+、Chromium／Edge／Chrome 和系统中文字体。在 server 目录执行 npm ci，再执行 npm start；访问 http://127.0.0.1:8787/ 。不要用静态服务器预览收费流程。

Windows 自动查找常见 Edge／Chrome 安装路径；Linux 可安装 Chromium 并设置 CHROMIUM_PATH。需要自定义时设置该变量为已安装的浏览器绝对路径。浏览器按队列合成作品，每次隔离页面，阻断外部网络请求，高清与预览共用 renderer.js 的绘图规则。

支付宝配置从 server/.alipay-sandbox.json 读取，仅使用官方沙箱网关。缺少配置时可预览和注册，不能下单。PORT 默认 8787；PUBLIC_ORIGIN 可设置已有 HTTPS 反代的完整 origin，不带路径或末尾斜杠。

## 核心接口

- GET /api/me：环境、商品、本人作品与订单。
- POST /api/auth/register、/login、/logout：账号与 HttpOnly 会话；有注册登录限流，尚无密码找回。
- POST /api/works：保存不可变作品版本，合成并存储私有成品；上传素材保存在私有 manifest 中。
- GET /api/works/:id/preview：本人带水印预览。
- POST /api/orders：通过 workId 创建固定价格订单，复用待付订单及已购授权。
- POST /api/orders/:id/checkout：支付宝页面付款 HTML。
- GET /api/orders/:id、POST /api/orders/:id/refresh：本人订单与验签查单。
- POST /api/orders/:id/close：确认未付后关闭。
- POST /api/alipay/notify：验签通知，幂等解锁作品。
- POST /api/works/:id/ticket：生成两分钟有效且绑定当前账号的下载凭证。
- GET /api/downloads/:token：再次校验购买与退款状态，交付无水印 PNG。

商品为 wallpaper_download（10 分）和 personalized_download（99 分）。普通商品仅生成图库规范版本，不接受客户端配图覆盖。历史三次测试包、扣次和预留代码未接入新网页；旧订单保留用于迁移和回归测试。

## 部署边界

数据库含账户、上传图片、成品与订单，保存在忽略的 server/data/ 内，需持久卷和访问控制，勿放入 Web 根目录或 Git。原始 art/ 留在服务端文件系统，Node 静态路由只输出带水印缩小版本。

反向代理必须把整个站点（包括 art/）交给 Node；不能同时配置静态 root 公开原始素材。不要使用通配 CORS 或信任任意 Host。已有 GitHub Pages／其他静态部署、公开仓库与历史素材链接必须另行处理，不能声称这些公开副本已被保护。

可参考部署形态：Nginx HTTPS → 127.0.0.1:8787，设置真实 PUBLIC_ORIGIN、client_max_body_size 32m、合适的 proxy_read_timeout；浏览器运行用户、数据库、备份与进程托管需在服务器配置。当前生产启动保护仍保留，不应通过取消保护直接宣称正式可收款。

## 验证与待办

npm test 覆盖真实图片合成、私有文件隔离、10 分定价、作品版本、重复通知、跨账号、下载过期、退款撤权及历史支付功能。测试使用模拟网关，不能代替真实沙箱付款、签约或生产验证。

真实沙箱付款仍需用户体验：可在沙箱收银台用官方沙箱买家账号、登录密码和支付密码付款；Android 用户也可使用沙箱支付宝客户端登录该买家后扫码付款。买家凭据只通过官方受控渠道获取，不写入仓库。

上线前需完成正式应用与签约、生产配置、人工付款与回跳验证、密码找回、客服退款政策、隐私与文件保存规则、公开素材迁移以及服务器部署。退款 SDK 与历史验证代码保留；新网页未开放自助退款，实际售后政策确定后再接入。
