/**
 * GameEngine - 谁是卧底 / 狼人杀 核心游戏逻辑
 * 纯逻辑层，不处理网络连接
 */

const GAME_PHASE = {
  WAITING: "waiting",       // 等待开始
  DEALING: "dealing",       // 发牌/出题中
  SPEAKING: "speaking",     // 发言阶段
  VOTING: "voting",         // 投票阶段
  ELIMINATING: "eliminating", // 公布淘汰结果
  FINISHED: "finished"      // 游戏结束
};

const ROLE = {
  CIVILIAN: "civilian",     // 平民
  SPY: "spy",               // 卧底（狼人）
  // 预留狼人杀扩展
  PROPHET: "prophet",       // 预言家
  WITCH: "witch",           // 女巫
  HUNTER: "hunter"          // 猎人
};

class GameEngine {
  constructor(config) {
    this.config = {
      totalPlayers: config.totalPlayers || 4,      // 总人数
      aiCount: config.aiCount || 3,                // AI数量
      spyCount: config.spyCount || 1,              // 卧底数量
      theme: config.theme || "随机主题",            // 游戏主题
      mode: config.mode || "undercover"             // 模式：undercover / werewolf
    };

    this.phase = GAME_PHASE.WAITING;
    this.round = 1;
    this.words = { flat: "", spy: "" };

    // 玩家数据：索引 0~(n-1)
    this.players = [];        // { id, name, isAI, aiIndex, role, word, alive, descriptions[], votes[] }
    this.currentSpeaker = 0;  // 当前发言玩家索引
    this.currentDescriptions = []; // 本轮发言
    this.currentVotes = [];   // 本轮投票
    this.roundHistory = [];   // 历史轮次

    this.winner = null;       // "civilian" | "spy" | null
  }

  // 初始化玩家列表（由外部调用，传入真人玩家信息）
  initPlayers(humanPlayers) {
    // humanPlayers: [{ id, name }]
    const total = this.config.totalPlayers;
    const aiCount = this.config.aiCount;
    const humanCount = humanPlayers.length;

    if (humanCount + aiCount !== total) {
      throw new Error("人数不匹配: 真人" + humanCount + " + AI" + aiCount + " != 总数" + total);
    }

    this.players = [];

    // 先加真人
    humanPlayers.forEach((h, idx) => {
      this.players.push({
        index: idx,
        id: h.id,
        name: h.name,
        isAI: false,
        aiIndex: -1,
        role: null,
        word: "",
        alive: true,
        descriptions: [],
        votes: [],
        innerThoughts: []
      });
    });

    // 再加AI
    const aiNames = ["阿废", "小卷", "阿二", "阿四", "阿五", "阿六", "阿七"];
    for (let i = 0; i < aiCount; i++) {
      this.players.push({
        index: humanCount + i,
        id: "ai_" + i,
        name: aiNames[i % aiNames.length],
        isAI: true,
        aiIndex: i,
        role: null,
        word: "",
        alive: true,
        descriptions: [],
        votes: [],
        innerThoughts: []
      });
    }
  }

  // 分配角色和词
  assignRolesAndWords(words) {
    this.words = words;
    const total = this.players.length;
    const spyCount = this.config.spyCount;

    // 随机选择卧底索引
    const indices = Array.from({ length: total }, (_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }

    // 前 spyCount 个是卧底
    const spyIndices = new Set(indices.slice(0, spyCount));

    this.players.forEach((p, idx) => {
      p.role = spyIndices.has(idx) ? ROLE.SPY : ROLE.CIVILIAN;
      p.word = spyIndices.has(idx) ? words.spy : words.flat;
    });

    this.phase = GAME_PHASE.SPEAKING;
    this.currentSpeaker = 0;
    this.currentDescriptions = new Array(total).fill("");
    this.currentVotes = new Array(total).fill(0);
    this.round = 1;
    this.roundHistory = [];
    this.winner = null;

    // 找到第一个存活的发言者
    this.advanceToNextAliveSpeaker();
  }

  // 推进到下一个存活的发言者
  advanceToNextAliveSpeaker() {
    const total = this.players.length;
    let start = this.currentSpeaker;
    do {
      this.currentSpeaker = (this.currentSpeaker + 1) % total;
      if (this.players[this.currentSpeaker].alive) break;
    } while (this.currentSpeaker !== start);
  }

  // 设置当前发言者（外部控制轮次时调用）
  setCurrentSpeaker(index) {
    if (index >= 0 && index < this.players.length && this.players[index].alive) {
      this.currentSpeaker = index;
    }
  }

  // 获取当前应该发言的玩家
  getCurrentSpeaker() {
    return this.players[this.currentSpeaker];
  }

  // 提交发言
  submitDescription(playerIndex, description, innerThought) {
    if (!this.players[playerIndex].alive) return false;
    this.currentDescriptions[playerIndex] = description;
    this.players[playerIndex].descriptions.push({ round: this.round, text: description });
    if (innerThought) {
      this.players[playerIndex].innerThoughts.push({ round: this.round, text: innerThought });
    }
    return true;
  }

  // 检查是否所有存活玩家都已发言
  isAllSpoken() {
    for (let i = 0; i < this.players.length; i++) {
      if (this.players[i].alive && !this.currentDescriptions[i]) {
        return false;
      }
    }
    return true;
  }

  // 进入投票阶段
  enterVotingPhase() {
    this.phase = GAME_PHASE.VOTING;
    this.currentVotes = new Array(this.players.length).fill(0);
    this.currentVoteReasons = [];
  }

  // 提交投票
  submitVote(playerIndex, targetIndex, reason) {
    if (!this.players[playerIndex].alive) return false;
    if (!this.players[targetIndex].alive) return false;
    if (playerIndex === targetIndex) return false;
    this.currentVotes[playerIndex] = targetIndex + 1; // 存为1-based，方便resolveVote统计
    this.players[playerIndex].votes.push({ round: this.round, target: targetIndex, reason: reason || "" });
    return true;
  }

  // 检查是否所有存活玩家都已投票
  isAllVoted() {
    for (let i = 0; i < this.players.length; i++) {
      if (this.players[i].alive && this.currentVotes[i] === 0) {
        return false;
      }
    }
    return true;
  }

  // 统计投票并执行淘汰
  resolveVote() {
    const aliveCount = this.players.filter(p => p.alive).length;
    const voteCounts = {};

    // 只统计存活玩家的投票
    for (let i = 0; i < this.players.length; i++) {
      if (this.players[i].alive && this.currentVotes[i] !== 0) {
        const target = this.currentVotes[i];
        voteCounts[target] = (voteCounts[target] || 0) + 1;
      }
    }

    // 找出最高票
    let maxVotes = -1;
    let candidates = [];
    for (let id = 1; id <= this.players.length; id++) {
      if (!this.players[id - 1].alive) continue;
      const count = voteCounts[id] || 0;
      if (count > maxVotes) {
        maxVotes = count;
        candidates = [id];
      } else if (count === maxVotes) {
        candidates.push(id);
      }
    }

    // 平票：无人出局
    if (candidates.length > 1) {
      return { tie: true, candidates, eliminated: null };
    }

    // 淘汰
    const eliminatedId = candidates[0];
    const eliminatedIndex = eliminatedId - 1;
    this.players[eliminatedIndex].alive = false;

    // 记录历史
    this.roundHistory.push({
      round: this.round,
      descriptions: [...this.currentDescriptions],
      eliminated: eliminatedIndex,
      votes: [...this.currentVotes],
      voteReasons: [...(this.currentVoteReasons || [])],
      isSpy: this.players[eliminatedIndex].role === ROLE.SPY
    });

    return { tie: false, eliminated: eliminatedIndex, isSpy: this.players[eliminatedIndex].role === ROLE.SPY };
  }

  // 检查胜负
  checkWinner() {
    const alivePlayers = this.players.filter(p => p.alive);
    const aliveSpy = alivePlayers.filter(p => p.role === ROLE.SPY);
    const aliveCivilians = alivePlayers.filter(p => p.role === ROLE.CIVILIAN);

    // 卧底全灭 → 平民胜利
    if (aliveSpy.length === 0) {
      this.winner = "civilian";
      this.phase = GAME_PHASE.FINISHED;
      return this.winner;
    }

    // 平民数量 ≤ 卧底数量 → 卧底胜利
    if (aliveCivilians.length <= aliveSpy.length) {
      this.winner = "spy";
      this.phase = GAME_PHASE.FINISHED;
      return this.winner;
    }

    return null;
  }

  // 进入下一轮
  nextRound() {
    this.round++;
    this.currentDescriptions = new Array(this.players.length).fill("");
    this.currentVotes = new Array(this.players.length).fill(0);
    this.currentVoteReasons = [];
    this.phase = GAME_PHASE.SPEAKING;
    this.currentSpeaker = 0;
    this.advanceToNextAliveSpeaker();
  }

  // 构建历史文本（给AI用）
  buildHistoryText(forPlayerIndex) {
    let text = "";
    if (this.roundHistory.length > 0) {
      text += "=== 已结束的轮次 ===\n";
      this.roundHistory.forEach((r, idx) => {
        text += "\n第" + (idx + 1) + "轮发言：\n";
        r.descriptions.forEach((d, i) => {
          if (d) {
            text += "- " + this.players[i].name + ": \"" + d + "\"\n";
          }
        });
        // 显示投票结果和理由
        if (r.voteReasons && r.voteReasons.length > 0) {
          text += "投票结果：\n";
          r.voteReasons.forEach(v => {
            text += "- " + this.players[v.voterIndex].name + " 投给 " + this.players[v.targetIndex].name;
            if (v.reason) text += "（" + v.reason + "）";
            text += "\n";
          });
        }
        text += "结果：" + this.players[r.eliminated].name + "被淘汰（" + (r.isSpy ? '卧底' : '平民') + "）\n";
      });
    }
    text += "\n=== 当前第" + this.round + "轮 ===\n";
    this.currentDescriptions.forEach((d, i) => {
      if (d) {
        text += "- " + this.players[i].name + ": \"" + d + "\"\n";
      }
    });
    // 显示当前轮已有的投票理由
    const currentVoteReasons = this.currentVoteReasons || [];
    if (currentVoteReasons.length > 0) {
      text += "已有投票：\n";
      currentVoteReasons.forEach(v => {
        text += "- " + this.players[v.voterIndex].name + " 投给 " + this.players[v.targetIndex].name;
        if (v.reason) text += "（" + v.reason + "）";
        text += "\n";
      });
    }
    text += "\n存活玩家：";
    this.players.forEach((p, i) => {
      if (p.alive) text += p.name + " ";
    });
    text += "\n你当前的词是：" + this.players[forPlayerIndex].word + "\n";
    return text;
  }

  // 获取给前端同步的游戏状态
  getPublicState() {
    return {
      phase: this.phase,
      round: this.round,
      winner: this.winner,
      currentSpeaker: this.currentSpeaker,
      players: this.players.map(p => ({
        index: p.index,
        id: p.id,
        name: p.name,
        isAI: p.isAI,
        alive: p.alive,
        descriptions: p.descriptions,
        votes: p.votes
      })),
      currentDescriptions: this.currentDescriptions,
      currentVotes: this.currentVotes
    };
  }

  // 获取某玩家的私密信息（只发给该玩家）
  getPrivateState(playerIndex) {
    const p = this.players[playerIndex];
    return {
      index: p.index,
      role: p.role,
      word: p.word,
      alive: p.alive
    };
  }

  // 获取赛后总结数据
  getBattleReportData() {
    let historyLines = "";
    this.roundHistory.forEach(r => {
      historyLines += "\n第" + r.round + "轮：\n";
      r.descriptions.forEach((d, i) => {
        if (d) historyLines += "- " + this.players[i].name + ": \"" + d + "\"\n";
      });
      historyLines += "淘汰：" + this.players[r.eliminated].name + "（" + (r.isSpy ? '卧底' : '平民') + "）\n";
    });

    return {
      theme: this.config.theme,
      flatWord: this.words.flat,
      spyWord: this.words.spy,
      result: this.winner === "civilian" ? "平民胜利" : "卧底胜利",
      historyLines
    };
  }
}

module.exports = { GameEngine, GAME_PHASE, ROLE };
