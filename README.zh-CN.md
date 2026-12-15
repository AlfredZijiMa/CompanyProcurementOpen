# FACET · 棱光珠宝石料采购工作台

[English](README.md) · [工程说明](docs/engineering.md) · [演示手册](frontend/public/assets/user-manual.html) · [MIT 许可](LICENSE)

一个支持中英文切换的珠宝采购项目。申请人先向石房查询库存，缺料后由买手询价，再经过两级审批、收货、退货、发票核对和归档。系统使用 Flask、React、TypeScript 和 SQLite，在本机生成演示数据。

![棱光珠宝采购工作台](docs/images/sign-in.jpg)

## 本地运行

安装 Python 3.13 和 Node.js 24，在项目根目录执行以下命令。

```sh
python app.py --setup
```

该命令会创建 `.venv`，安装前后端依赖，构建前端并启动服务。以后在 Windows 运行 `.\.venv\Scripts\python.exe app.py` 即可。

<details>
<summary>在 Windows PowerShell 中分步安装</summary>

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe app.py
```

</details>

首次运行需要初始化数据库，生成 18 个账号、3 家虚构供应商和 11 张工单。服务启动后，打开[本机登录页面](http://127.0.0.1:5000/login)。以后可以直接在 PyCharm 中选择项目虚拟环境并运行 [app.py](app.py)。

用 `demo_requester` 登录。普通演示账号的初始密码保存在服务端电脑的 `instance/facet/demo-password.txt`。管理员 `demo_admin` 使用独立密码，保存在 `instance/facet/admin-password.txt`。

默认监听所有 IPv4 网络接口，端口为 5000。同一可信局域网内的设备可打开终端显示的局域网地址。连接情况取决于本机防火墙和网络设置。修改 [app.py](app.py) 的 `PORT` 后重启即可更换端口。只在本机使用时，可将 `HOST` 改为 `"127.0.0.1"`。

## 演示路线

![申请人的待办工单与石料明细](docs/images/inbox.png)

| 账号 | 工单 | 可以体验的操作 |
| --- | --- | --- |
| `demo_requester` | DEMO-001、003 | 查看草稿和多条石料需求，试用 Excel 导入预览 |
| `demo_requester` | DEMO-005 | 查看直接从库存供料的归档工单 |
| `demo_diamond` | DEMO-006 | 比较供应商报价，核对价格 |
| `demo_final` | DEMO-007 | 预审订购单，核对每项石料的供应商 |
| `demo_boss` | DEMO-008 | 查看预审记录及最终审批 |
| `demo_py` | DEMO-009 | 查收送货批次 |
| `demo_diamond` | DEMO-010 | 核对发票并完成结算 |
| `demo_requester` | DEMO-011 | 查阅完整的采购归档与打印单据 |
| `demo_admin` | 全部工单 | 查看业务监控、供应商、派单、账号与稽核 |

切换角色前请保存修改并退出登录。通过和退回操作会立即生效。重启后会保留本机数据。需要重建演示时，请先停止服务，将 `instance/facet` 移到仓库以外的私有备份目录，再次启动服务。

## 开发与发布

- 前端使用 Vite。保持 Python 服务运行，在另一个终端执行 `npm.cmd --prefix frontend run dev`，打开 [5173 端口](http://127.0.0.1:5173)。如果修改了后端端口，启动 Vite 前设置 `FACET_API_PORT`。
- 执行 `python -m pytest -q`、`npm.cmd --prefix frontend test` 和 `npm.cmd --prefix frontend run check:i18n` 运行测试和翻译检查。前端改动后重新构建，即可更新 5000 端口的页面。
- 本项目用于本地演示，采用 HTTP，普通账号共享初始密码。请只使用虚构数据，避免对外网开放服务。不要上传本地数据库、密码、日志或工作簿。
- 在 Git 工作目录执行 `python scripts/source_release.py --zip` 检查并导出源码包。发布前仍需人工核对文件及截图。

应用代码使用 [MIT 许可](LICENSE)。字体许可见 [英文说明](README.md#license)。
