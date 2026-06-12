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

// 获取所有房间列表（给大厅展示用）
function getRoomList() {
  const list = [];
  for (const [roomId, room] of rooms) {
    const maxHumans = room.config.totalPlayers - room.config.aiCount;
    const humanCount = room.players.size;
    list.push({
      roomId,
      hostName: room.players.size > 0 ? Array.from(room.players.values())[0].name : "-",
      status: room.status, // waiting / playing / finished
      humanCount,
      maxHumans,
      totalPlayers: room.config.totalPlayers,
      aiCount: room.config.aiCount,
      spyCount: room.config.spyCount,
      isFull: humanCount >= maxHumans
    });
  }
  return list;
}

// 向所有未在房间中的玩家广播房间列表更新
function broadcastRoomList() {
  const list = getRoomList();
  io.emit("room_list_update", list);
}

// Socket.io 连接处理
io.on("connection", (socket) => {
  console.log("玩家连接:", socket.id);

  // 连接时发送房间列表
  socket.emit("room_list_update", getRoomList());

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
    broadcastRoomList();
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
    broadcastRoomList();
  });

  // 离开房间
  socket.on("leave_room", () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (room) {
      room.leave(socket.id);
      // 如果房间被销毁了（房主离开），从map中删除
      if (room.players.size === 0 || !room.hostId) {
        rooms.delete(currentRoomId);
        console.log("清理房间（离开触发）:", currentRoomId);
      }
      currentRoomId = null;
      socket.emit("room_left");
    }
    broadcastRoomList();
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
    if (room) {
      room.startGame(socket.id, data?.theme);
      broadcastRoomList();
    }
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

  // 游戏结束后返回房间
  socket.on("back_to_room", () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;
    room.resetRoom();
    broadcastRoomList();
  });

  // 断连处理
  socket.on("disconnect", () => {
    console.log("玩家断开:", socket.id);
    if (currentRoomId) {
      const room = rooms.get(currentRoomId);
      if (room) {
        room.leave(socket.id);
        // 如果房间被销毁了（房主离开），从map中删除
        if (room.players.size === 0 || !room.hostId) {
          rooms.delete(currentRoomId);
          console.log("清理房间（断连触发）:", currentRoomId);
        }
      }
      currentRoomId = null;
      broadcastRoomList();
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
      broadcastRoomList();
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
