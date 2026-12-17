# ZenMark Self-Hosted Zero-Plaintext Sync Server

面向 **1C / 1G RAM / 20 GB 磁盘** 轻量 VPS 打造的墨简（ZenMark）私人同步后端：

- **零依赖单文件二进制**：纯 Go + SQLite WAL（`modernc.org/sqlite`，无 CGO、无需 Docker），常驻内存 < 30 MB。
- **服务端零明文（E2EE Mandatory）**：服务端拒绝一切未封装为 `{ v, iv, ct }` AES-256-GCM 密文信封的文档/偏好上传；标题、正文、标签、TOTP 密钥与图片全部在客户端端到端加密。
- **20 GB 磁盘空间守护**：
  - 客户端图片按 `HMAC-SHA256(macKey, rawBytes)` 去重上传至独立密文 Blob 目录；
  - SQLite 密文记录采用 Gzip 压缩 + `auto_vacuum(INCREMENTAL)`；
  - 硬性总配额保护（默认 `SYNC_MAX_DATA_BYTES=8GB`，超出返回 `507 Insufficient Storage`）；
  - 每 12 小时自动清理超过 30 天的删除墓碑与超过 7 天无引用的孤儿密文图片并回收 WAL 空间。
- **实时多端推送**：WebSocket `/api/sync/ws` 变更广播，支持 Windows 桌面端、Android 移动端与 Web 实时同步。

## 1. 本地交叉编译（Windows PowerShell）

```powershell
Set-Location server
$env:GOOS = "linux"
$env:GOARCH = "amd64"
$env:CGO_ENABLED = "0"
go build -trimpath -ldflags="-s -w" -o zenmark-sync-linux-amd64 .
```

## 2. 上传并一键部署到 VPS（以 `tw1.nglsls.site` / `35.206.233.220` 为例）

1. 确保域名 `tw1.nglsls.site` 的 DNS `A` 记录已指向 VPS IP，并在 GCP 防火墙放行 **TCP 80 / 443**。
2. 上传二进制与部署脚本（将 `<your-ssh-user>` 替换为你的非 root SSH 用户名）：

```powershell
scp server/zenmark-sync-linux-amd64 server/deploy/Caddyfile server/deploy/zenmark-sync.service server/deploy/install-vps.sh <your-ssh-user>@35.206.233.220:~/
```

3. 在 VPS 上执行一键安装：

```bash
chmod +x ~/install-vps.sh
sudo SYNC_DOMAIN=tw1.nglsls.site SYNC_USERNAME=admin SYNC_PASSWORD='请替换为高强度登录密码' bash ~/install-vps.sh
```

安装完成后访问 `https://tw1.nglsls.site/api/health`，返回 `{"e2ee":"required","ok":true,"service":"zenmark-sync"}` 即部署成功。

## 3. 备份与升级

- **全量密文备份**（直接打包 `/var/lib/zenmark-sync`，全密文，可放心存网盘/本地）：
  ```bash
  sudo tar -czf zenmark-backup-$(date +%F).tar.gz /var/lib/zenmark-sync
  ```
- **修改登录密码**：
  ```bash
  /usr/local/bin/zenmark-sync hash-password '新密码'
  # 将生成的哈希写入 /etc/zenmark-sync.env 中的 SYNC_PASSWORD_HASH 后重启：
  sudo systemctl restart zenmark-sync
  ```
