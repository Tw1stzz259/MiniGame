# 谁是卧底 / 狼人杀

联机版谁是卧底（Undercover）游戏，基于 Node.js + Express + Socket.IO。

## 前置要求

- [Node.js](https://nodejs.org/) >= 18

## 快速开始

```bash
# 1. 进入服务端目录
cd server

# 2. 安装依赖
npm install

# 3. 配置环境变量（复制 .env.example 并填写）
cp .env.example .env
```

编辑 `.env`，填入你的 DeepSeek API Key：

```env
DEEPSEEK_API_KEY=sk-your-key-here
```

## 启动

```bash
npm start
```

服务默认运行在 `http://localhost:3000`，可通过 `.env` 中的 `PORT` 修改端口。

## 项目结构

```
├── online.html          # 前端页面
├── server/
│   ├── server.js        # 服务入口
│   ├── .env.example     # 环境变量模板
│   └── src/
│       ├── ai/          # AI 玩家逻辑
│       └── game/        # 游戏引擎 & 房间管理
└── README.md
```
