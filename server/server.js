require("dotenv").config();
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const GameRoom = require("./src/game/GameRoom");
const AIAgent = require("./src/ai/AIAgent");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.DEEPSEEK_API_KEY;
const BASE_URL = process.env.DEEPSEEK_BASE_URL;

if (!API_KEY) {
  console.error("错误: 请在 .env 文件中设置 DEEPSEEK_API_KEY");
  process.exit(1);
}

// 创建AI代理
const aiAgent = new AIAgent(API_KEY, BASE_URL);

// 创建Express应用
const app = express();
const server = http.createServer(app);

// 创建Socket.io实例
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  },
  pingTimeout: 60000,
  pingInterval: 25000
});

// 房间管理
const rooms = new Map(); // roomId -> GameRoom

function generateRoomId() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

// Socket.io 连接处理
io.on("connection", (socket) => {
  console.log("玩家连接:", socket.id);

  let currentRoomId = null;

  // 创建房间
  socket.on("create_room", (data) => {
    const { name, config } = data || {};
    const roomId = generateRoomId();
    const room = new GameRoom(roomId, io);
    room.setAIAgent(aiAgent);

    if (config) {
      room.config.totalPlayers = config.totalPlayers || 4;
      room.config.aiCount = config.aiCount || 3;
      room.config.spyCount = config.spyCount || 1;
    }

    rooms.set(roomId, room);

    // 房主自动加入
    if (room.join(socket, name)) {
      currentRoomId = roomId;
      socket.emit("room_created", { roomId, config: room.config });
    }
  });

  // 加入房间
  socket.on("join_room", (data) => {
    const { roomId, name } = data || {};
    if (!roomId) {
      socket.emit("error", { message: "房间号不能为空" });
      return;
    }

    const room = rooms.get(roomId.toUpperCase());
    if (!room) {
      socket.emit("error", { message: "房间不存在" });
      return;
    }

    if (room.join(socket, name)) {
      currentRoomId = roomId.toUpperCase();
      socket.emit("room_joined", { roomId: roomId.toUpperCase() });
    }
  });

  // 离开房间
  socket.on("leave_room", () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (room) {
      room.leave(socket.id);
      currentRoomId = null;
      socket.emit("room_left");
    }
  });

  // 准备/取消准备
  socket.on("toggle_ready", () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (room) room.toggleReady(socket.id);
  });

  // 更新房间配置（仅房主）
  socket.on("update_config", (data) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (room) room.updateConfig(socket.id, data);
  });

  // 开始游戏（仅房主）
  socket.on("start_game", (data) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (room) room.startGame(socket.id, data?.theme);
  });

  // 提交发言
  socket.on("submit_description", (data) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.engine) return;

    const player = room.getPlayerInfo(socket.id);
    if (!player || player.index === -1) return;

    room.submitDescription(player.index, data.description, data.innerThought);
  });

  // 提交投票
  socket.on("submit_vote", (data) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.engine) return;

    const player = room.getPlayerInfo(socket.id);
    if (!player || player.index === -1) return;

    room.submitVote(player.index, data.targetIndex, data.reason, data.innerThought);
  });

  // 断连处理
  socket.on("disconnect", () => {
    console.log("玩家断开:", socket.id);
    if (currentRoomId) {
      const room = rooms.get(currentRoomId);
      if (room) {
        room.leave(socket.id);
      }
      currentRoomId = null;
    }
  });
});

// 定时清理空房间
setInterval(() => {
  for (const [roomId, room] of rooms) {
    if (room.players.size === 0 && room.status !== "playing") {
      room.destroy();
      rooms.delete(roomId);
      console.log("清理空房间:", roomId);
    }
  }
}, 60000);

server.listen(PORT, () => {
  console.log("=====================================");
  console.log("  谁是卧底 / 狼人杀 联机服务器已启动");
  console.log("  端口:", PORT);
  console.log("  WebSocket 地址: ws://localhost:" + PORT);
  console.log("=====================================");
});
