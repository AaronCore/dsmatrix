# DSMatrix Console & Server __VERSION__ 离线安装包

面向已经安装 Docker Engine 和 Docker Compose 的 Linux x86-64 主机。镜像包含 DSMatrix 和 PostgreSQL，外部模型、SSO 和安装 Docker 自身需另行准备。

解包并进入目录后，生成首次部署配置。将公网部署时的 `DSMATRIX_PUBLIC_URL` 改为实际 HTTPS 地址，并用反向代理或隧道转发到本机控制台端口。可在 `.env` 中追加其他官方支持的服务端环境变量（如 `DSMATRIX_PASSWORD_LOGIN`、`DSMATRIX_TENANT_NAME`、`DSMATRIX_TIMEZONE`、`DSMATRIX_TLS_CA_FILE`、`DSMATRIX_UPSTREAM_URL`、`OIDC_*`）。

```sh
tar -xzf DSMatrix-Server-__VERSION__-linux-amd64-offline.tar.gz
cd DSMatrix-Server-__VERSION__-linux-amd64-offline
umask 077
cp .env.example .env
printf 'DSMATRIX_SERVER_SECRET=%s\nDSMATRIX_BOOTSTRAP_TOKEN=%s\nPOSTGRES_PASSWORD=%s\n' \
  "$(openssl rand -hex 48)" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" >> .env
docker load -i images.tar
docker compose up -d --no-build --pull never --wait
curl --fail http://127.0.0.1:8080/healthz
```

预期健康检查返回 `{"ok":true,"version":"__VERSION__"}`。打开 `/console/`，用 `.env` 中的 `DSMATRIX_BOOTSTRAP_TOKEN` 登录并创建正式管理员。保留 `.env` 和两个持久卷。此包用于新装，已有 DSMatrix 实例应先备份数据库和数据卷，再按官方升级说明操作。

- DSMatrix 镜像：`ghcr.io/__OWNER__/dsmatrix-server@sha256:__SERVER_DIGEST__`
- PostgreSQL 镜像：`postgres@sha256:__POSTGRES_DIGEST__`（Linux AMD64）
- [DSMatrix 发布说明](https://github.com/__OWNER__/dsmatrix/releases/tag/console-v__VERSION__)
