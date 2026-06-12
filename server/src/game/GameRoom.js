const { GameEngine, GAME_PHASE } = require("./GameEngine");
const AIAgent = require("../ai/AIAgent");

class GameRoom {
  constructor(roomId, io) {
    this.id = roomId;
    this.io = io;
    this.namespace = io.to(roomId);

    // 房间状态
    this.status = "waiting"; // waiting / playing / finished
    this.hostId = null;      // 房主socket id
    this.players = new Map(); // socketId -> { socket, name, index, isReady }
    this.config = {
      totalPlayers: 4,
      aiCount: 3,
      spyCount: 1,
      theme: ""
    };

    this.engine = null;
    this.aiAgent = null;
    this.speakTimeout = null;
    this.voteTimeout = null;
  }

  // 设置AI代理
  setAIAgent(aiAgent) {
    this.aiAgent = aiAgent;
  }

  // 玩家加入
  join(socket, name) {
    if (this.status !== "waiting") {
      socket.emit("error", { message: "游戏已开始，无法加入" });
      return false;
    }
    if (this.players.size >= this.config.totalPlayers - this.config.aiCount) {
      socket.emit("error", { message: "房间已满" });
      return false;
    }

    this.players.set(socket.id, {
      socket,
      name: name || "玩家" + (this.players.size + 1),
      index: -1,
      isReady: false
    });

    socket.join(this.id);

    // 第一个加入的是房主
    if (!this.hostId) {
      this.hostId = socket.id;
    }

    this.broadcastRoomState();
    return true;
  }

  // 玩家离开
  leave(socketId) {
    const player = this.players.get(socketId);
    if (!player) return;

    player.socket.leave(this.id);
    this.players.delete(socketId);

    const isHost = socketId === this.hostId;

    // 房主离开，直接销毁房间（通知其他玩家房间已关闭）
    if (isHost) {
      this.broadcast("room_closed", { reason: "房主已离开，房间关闭" });
      this.hostId = null;
      this.players.clear();
      this.destroy();
      return;
    }

    if (this.status === "playing") {
      // 游戏中有人离开，标记为离线
      this.broadcast("player_left", { socketId, name: player.name });
    } else {
      this.broadcastRoomState();
    }

    // 房间空了，通知外部清理
    if (this.players.size === 0) {
      this.destroy();
    }
  }

  // 玩家准备/取消准备
  toggleReady(socketId) {
    if (this.status !== "waiting") return;
    const player = this.players.get(socketId);
    if (!player) return;
    player.isReady = !player.isReady;
    this.broadcastRoomState();
  }

  // 房主更新配置
  updateConfig(socketId, newConfig) {
    if (socketId !== this.hostId) return;
    if (this.status !== "waiting") return;

    if (newConfig.totalPlayers) this.config.totalPlayers = Math.max(4, Math.min(8, parseInt(newConfig.totalPlayers)));
    if (newConfig.aiCount !== undefined) this.config.aiCount = Math.max(0, Math.min(this.config.totalPlayers - 1, parseInt(newConfig.aiCount)));
    if (newConfig.spyCount) this.config.spyCount = Math.max(1, Math.min(3, parseInt(newConfig.spyCount)));
    if (newConfig.theme) this.config.theme = newConfig.theme;

    this.broadcastRoomState();
  }

  // 房主开始游戏
  async startGame(socketId, theme) {
    if (socketId !== this.hostId) return;
    if (this.status !== "waiting") return;

    // 检查是否所有人都准备好了
    const humanPlayers = Array.from(this.players.values());
    if (humanPlayers.some(p => !p.isReady)) {
      this.broadcast("error", { message: "还有玩家未准备" });
      return;
    }

    if (humanPlayers.length + this.config.aiCount !== this.config.totalPlayers) {
      this.broadcast("error", { message: "人数不足，需要 " + this.config.totalPlayers + " 人（当前真人 " + humanPlayers.length + " + AI " + this.config.aiCount + "）" });
      return;
    }

    this.config.theme = theme || "随机主题";
    this.status = "playing";

    // 初始化游戏引擎
    this.engine = new GameEngine({
      totalPlayers: this.config.totalPlayers,
      aiCount: this.config.aiCount,
      spyCount: this.config.spyCount,
      theme: this.config.theme,
      mode: "undercover"
    });

    // 初始化玩家
    const humanList = humanPlayers.map(p => ({ id: p.socket.id, name: p.name }));
    this.engine.initPlayers(humanList);

    // 分配索引给真人玩家
    this.engine.players.forEach((p, idx) => {
      if (!p.isAI) {
        const roomPlayer = humanPlayers.find(rp => rp.socket.id === p.id);
        if (roomPlayer) roomPlayer.index = idx;
      }
    });

    // 调用AI生成词对
    try {
      const words = await this.aiAgent.generateWords(this.config.theme);
      this.engine.assignRolesAndWords(words);
    } catch (e) {
      console.error("生成词对失败:", e);
      this.broadcast("error", { message: "AI出题失败: " + e.message });
      this.status = "waiting";
      return;
    }

    // 广播游戏开始
    this.broadcast("game_started", {
      theme: this.config.theme,
      publicState: this.engine.getPublicState()
    });

    // 给每个真人玩家发送私密信息（词+角色）
    this.engine.players.forEach((p, idx) => {
      if (!p.isAI) {
        const roomPlayer = humanPlayers.find(rp => rp.socket.id === p.id);
        if (roomPlayer) {
          roomPlayer.socket.emit("private_info", this.engine.getPrivateState(idx));
        }
      }
    });

    // 开始第一轮发言
    setTimeout(() => this.startSpeakingPhase(), 2000);
  }

  // 开始发言阶段
  startSpeakingPhase() {
    if (!this.engine || this.engine.phase !== GAME_PHASE.SPEAKING) return;

    const speaker = this.engine.getCurrentSpeaker();
    if (!speaker) return;

    this.broadcast("speaking_turn", {
      playerIndex: speaker.index,
      name: speaker.name,
      isAI: speaker.isAI,
      round: this.engine.round
    });

    // 如果是AI，自动发言
    if (speaker.isAI) {
      this.speakTimeout = setTimeout(() => this.handleAISpeak(speaker.index), 1500);
    }
  }

  // 处理AI发言
  async handleAISpeak(aiIndex) {
    if (!this.engine || this.engine.phase !== GAME_PHASE.SPEAKING) return;
    const speaker = this.engine.players[aiIndex];
    if (!speaker || !speaker.alive || !speaker.isAI) return;

    const historyText = this.engine.buildHistoryText(aiIndex);
    try {
      const result = await this.aiAgent.speak(
        speaker.aiIndex,
        speaker.name,
        speaker.word,
        historyText,
        this.engine.round
      );
      this.submitDescription(aiIndex, result.description, result.innerThought);
    } catch (e) {
      console.error("AI发言失败:", e);
    }
  }

  // 真人玩家提交发言
  submitDescription(playerIndex, description, innerThought) {
    if (!this.engine || this.engine.phase !== GAME_PHASE.SPEAKING) return false;

    const success = this.engine.submitDescription(playerIndex, description, innerThought);
    if (!success) return false;

    const player = this.engine.players[playerIndex];

    // 广播发言
    this.broadcast("player_spoke", {
      playerIndex,
      name: player.name,
      description,
      innerThought,
      round: this.engine.round
    });

    // 检查是否所有人都发言了
    if (this.engine.isAllSpoken()) {
      setTimeout(() => this.startVotingPhase(), 1500);
    } else {
      // 推进到下一个发言者
      this.engine.advanceToNextAliveSpeaker();
      this.startSpeakingPhase();
    }

    return true;
  }

  // 开始投票阶段
  startVotingPhase() {
    if (!this.engine) return;
    this.engine.enterVotingPhase();

    this.broadcast("voting_phase", {
      publicState: this.engine.getPublicState(),
      countdown: 30
    });

    // 30秒倒计时，超时未投的真人玩家自动弃票
    this.voteTimeout = setTimeout(() => {
      this.handleVoteTimeout();
    }, 30000);

    // AI延迟2秒后开始投票
    setTimeout(() => this.handleAIVotes(), 2000);
  }

  // 投票超时处理
  handleVoteTimeout() {
    if (!this.engine || this.engine.phase !== GAME_PHASE.VOTING) return;

    // 检查哪些存活真人玩家还没投票
    for (let i = 0; i < this.engine.players.length; i++) {
      const p = this.engine.players[i];
      if (p.alive && !p.isAI && this.engine.currentVotes[i] === 0) {
        // 自动弃票（随机投一个存活玩家）
        const validTargets = this.engine.players
          .map((pl, idx) => ({ idx, alive: pl.alive }))
          .filter(x => x.alive && x.idx !== i);
        if (validTargets.length > 0) {
          const randomTarget = validTargets[Math.floor(Math.random() * validTargets.length)];
          this.submitVote(i, randomTarget.idx, "超时未投票，系统随机", "");
        }
      }
    }
  }

  // AI投票
  async handleAIVotes() {
    if (!this.engine || this.engine.phase !== GAME_PHASE.VOTING) return;

    for (let i = 0; i < this.engine.players.length; i++) {
      const p = this.engine.players[i];
      if (!p.alive || !p.isAI) continue;

      const validTargets = this.engine.players
        .map((pl, idx) => ({ idx, alive: pl.alive }))
        .filter(x => x.alive && x.idx !== i)
        .map(x => x.idx + 1);

      if (validTargets.length === 0) continue;

      try {
        const historyText = this.engine.buildHistoryText(i);
        const result = await this.aiAgent.vote(
          p.aiIndex,
          p.name,
          p.word,
          historyText,
          validTargets,
          this.engine.round
        );
        this.submitVote(i, result.suspectId - 1, result.description, result.innerThought);
      } catch (e) {
        console.error("AI投票失败:", e);
      }
    }
  }

  // 真人玩家提交投票
  submitVote(playerIndex, targetIndex, reason, innerThought) {
    if (!this.engine || this.engine.phase !== GAME_PHASE.VOTING) return false;

    const success = this.engine.submitVote(playerIndex, targetIndex, reason);
    if (!success) return false;

    const player = this.engine.players[playerIndex];
    const target = this.engine.players[targetIndex];

    // 存储投票理由到当前轮
    if (!this.engine.currentVoteReasons) this.engine.currentVoteReasons = [];
    this.engine.currentVoteReasons.push({ voterIndex: playerIndex, targetIndex, reason: reason || "", innerThought: innerThought || "" });

    // 广播投票
    this.broadcast("vote_cast", {
      playerIndex,
      name: player.name,
      targetIndex,
      targetName: target.name,
      reason,
      innerThought
    });

    // 检查是否所有人都投票了
    if (this.engine.isAllVoted()) {
      if (this.voteTimeout) clearTimeout(this.voteTimeout);
      setTimeout(() => this.resolveElimination(), 2000);
    }

    return true;
  }

  // 执行淘汰
  resolveElimination() {
    if (!this.engine) return;

    const result = this.engine.resolveVote();

    if (result.tie) {
      // 平票
      this.broadcast("vote_tie", {
        candidates: result.candidates,
        publicState: this.engine.getPublicState()
      });

      // 清空本轮，进入下一轮
      setTimeout(() => {
        this.engine.nextRound();
        this.broadcast("round_started", {
          round: this.engine.round,
          publicState: this.engine.getPublicState()
        });
        this.startSpeakingPhase();
      }, 3000);
      return;
    }

    // 有人被淘汰
    const eliminated = this.engine.players[result.eliminated];
    this.broadcast("player_eliminated", {
      playerIndex: result.eliminated,
      name: eliminated.name,
      isSpy: result.isSpy,
      publicState: this.engine.getPublicState()
    });

    // 检查胜负
    const winner = this.engine.checkWinner();
    if (winner) {
      setTimeout(() => this.endGame(), 2000);
      return;
    }

    // 游戏继续
    setTimeout(() => {
      this.engine.nextRound();
      this.broadcast("round_started", {
        round: this.engine.round,
        publicState: this.engine.getPublicState()
      });
      this.startSpeakingPhase();
    }, 3000);
  }

  // 游戏结束
  async endGame() {
    if (!this.engine) return;
    this.status = "finished";

    const reportData = this.engine.getBattleReportData();
    let comment = "";
    try {
      comment = await this.aiAgent.comment(reportData);
    } catch (e) {
      comment = "院长脑子短路了...";
    }

    // 揭晓所有人的真实身份
    const roles = this.engine.players.map(p => ({
      index: p.index,
      name: p.name,
      role: p.role,
      word: p.word,
      alive: p.alive
    }));

    this.broadcast("game_over", {
      winner: this.engine.winner,
      words: this.engine.words,
      roles,
      comment,
      history: this.engine.roundHistory,
      roomId: this.id
    });
  }

  // 游戏结束后重置房间，回到等待状态
  resetRoom() {
    this.status = "waiting";
    this.engine = null;
    // 重置所有玩家准备状态
    this.players.forEach(p => {
      p.isReady = false;
      p.index = -1;
    });
    if (this.speakTimeout) clearTimeout(this.speakTimeout);
    if (this.voteTimeout) clearTimeout(this.voteTimeout);
    this.broadcastRoomState();
  }

  // 广播房间状态
  broadcastRoomState() {
    const playerList = Array.from(this.players.values()).map(p => ({
      socketId: p.socket.id,
      name: p.name,
      isHost: p.socket.id === this.hostId,
      isReady: p.isReady
    }));

    this.broadcast("room_state", {
      roomId: this.id,
      hostId: this.hostId,
      config: this.config,
      status: this.status,
      players: playerList
    });
  }

  // 通用广播
  broadcast(event, data) {
    this.io.to(this.id).emit(event, data);
  }

  // 获取某玩家的房间信息
  getPlayerInfo(socketId) {
    return this.players.get(socketId);
  }

  // 清理
  destroy() {
    if (this.speakTimeout) clearTimeout(this.speakTimeout);
    if (this.voteTimeout) clearTimeout(this.voteTimeout);
    this.engine = null;
  }
}

module.exports = GameRoom;
