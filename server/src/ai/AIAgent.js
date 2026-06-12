const AI_CONFIGS = [
  { name: "阿废", model: "deepseek-chat", temperature: 0.9 },
  { name: "小卷", model: "deepseek-chat", temperature: 0.9 },
  { name: "阿二", model: "deepseek-chat", temperature: 0.9 },
  { name: "阿四", model: "deepseek-chat", temperature: 0.9 },
  { name: "阿五", model: "deepseek-chat", temperature: 0.9 },
  { name: "阿六", model: "deepseek-chat", temperature: 0.9 },
  { name: "阿七", model: "deepseek-chat", temperature: 0.9 }
];

class AIAgent {
  constructor(apiKey, baseUrl) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl || "https://api.deepseek.com/v1";
  }

  async call(aiIndex, systemPrompt, userPrompt, isJson = false) {
    const cfg = AI_CONFIGS[aiIndex % AI_CONFIGS.length];
    const url = this.baseUrl + "/chat/completions";
    const payload = {
      model: cfg.model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature: cfg.temperature
    };
    if (isJson) {
      payload.response_format = { type: "json_object" };
    }

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + this.apiKey
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error("API " + res.status + ": " + errText.substring(0, 200));
    }

    const data = await res.json();
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error("API returned empty content");

    if (isJson) {
      // 从返回文本中提取JSON（兼容模型返回markdown代码块的情况）
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) return JSON.parse(jsonMatch[0]);
      throw new Error("Failed to parse JSON from AI response: " + text.substring(0, 100));
    }
    return text;
  }

  // 生成词对
  async generateWords(theme) {
    const system = `你是"谁是卧底"游戏的出题人。根据用户给的主题，生成一对意思相近但不同的搞笑中文词语。两个词必须语义相近但可以区分，区分度要足够高，不要过于相近。\n\n【关键要求】\n- 两个词必须是不同的具体事物/人物/角色，不能是同一事物的不同称呼、谐音梗或别称（比如不能出"亚索"和"托儿索"，必须是"亚索"和"永恩"这种不同的角色）\n- 平民词和卧底词应该是同一类但不同的实体，让玩家能通过描述区分出来\n- 要搞笑、有梗、带讽刺，出词贴近中文互联网的抽象环境\n- 每次必须生成不同的词对，不要重复最常见的答案，尽可能出人意料、有创意\n\n【反例】\n- ❌ "亚索"和"托儿索"（同一角色的谐音梗，区分度太低）\n- ❌ "麦当劳"和"金拱门"（同一事物的不同称呼）\n- ❌ "疯狂星期四"和"V我50"（同一梗的不同表达）\n\n【正例】\n- ✅ "亚索"和"永恩"（两个不同的LOL英雄）\n- ✅ "蜜雪冰城"和"茶颜悦色"（两个不同的奶茶品牌）\n- ✅ "拼多多"和"淘宝"（两个不同的电商平台）`;
    const user = '主题：' + theme + '\n\n请严格按以下JSON格式返回，字段名必须是flat和spy：\n{"flat": "平民词", "spy": "卧底词"}';
    const result = await this.call(0, system, user, true);
    const flat = result.flat || result.平民词 || result.normal;
    const spy = result.spy || result.卧底词 || result.undercover;
    if (!flat || !spy || flat === spy) throw new Error("invalid word pair");
    return { flat, spy };
  }

  // AI发言
  async speak(aiIndex, name, secretWord, historyText, round) {
    const system = '你正在玩"谁是卧底"游戏，你的名字是' + name + '。\n\n【规则】\n4人各拿一个秘密词，其中1人是卧底——卧底的词和其他3人不同但相近。每轮每人用1-2句话隐晦描述自己的词，然后投票淘汰嫌疑人。\n\n【你不知道自己是不是卧底】\n你只知道自己的词，不知道别人的词，也不知道自己是不是卧底。你需要通过观察别人描述的词是否和你的词一致来判断身份。\n\n【你的秘密词】' + secretWord + '\n\n' + historyText + '\n\n【发言策略】\n- 用1-2句隐晦描述你的词，说一个特征让别人能联想到、但不至于一眼看穿\n- 核心技巧：选择一个"既适用于你的词，也可能适用于相近词"的角度——这样无论你是平民还是卧底，都不会暴露\n- 如果前面有人发言了，仔细分析他们暗示的词是否和你的词一致\n- 如果多数人暗示的词和你不同，你可能是卧底——此时更要找你的词和他们词的共同点来描述，避免暴露\n- 如果多数人暗示的词和你一致，你是平民——可以稍具体一点，帮队友识别你\n- 绝对不能直接说出秘密词或太明显的同义词\n- 用你自然的说话方式表达，不要用固定套话开头，不要刻意堆砌某种风格词汇，说话风格可以更贴近贴吧老哥抽象风格，或者互联网网友的风格，说话不要过于严谨，可以适量玩梗\n\n返回严格JSON格式：{"description": "你的发言", "innerThought": "你的推理：你根据别人的描述判断自己可能是平民还是卧底"}';
    const user = "请生成第" + round + "轮的发言";
    try {
      return await this.call(aiIndex, system, user, true);
    } catch (e) {
      console.error("AI speak failed:", e.message);
      return {
        description: "这东西吧，怎么说呢，反正挺常见的。",
        innerThought: "接口出错，自动开启防御模式..."
      };
    }
  }

  // AI投票
  async vote(aiIndex, name, secretWord, historyText, validTargets, round) {
    const targetStr = validTargets.join(",");
    const system = '你正在玩"谁是卧底"游戏，你的名字是' + name + '。\n\n【规则】4人中1人是卧底，卧底的词和其他3人不同但相近。你不知道自己是不是卧底，要通过分析别人的描述来判断。\n\n' + historyText + '\n\n【绝对禁止——违反任一条即判负】\n- 投票理由中绝对不能提及你自己的秘密词是什么！不能说"我的词是xxx"、"我拿到的词暗示xxx"之类的话！\n- 投票理由中绝对不能出现任何与你的秘密词相同、相近、相关的字词！包括近义词、同义词、谐音词、拆字词、缩写等一切相关表达！\n- 举例（假设你的词是"闭环"）：不能说"他没有提到闭环的完整性和循环性"（因为提到了"闭环"），不能说"他的描述没有涵盖回路的概念"（因为"回路"是近义词），不能说"他没提首尾相连"（因为这是对词义的拆解）\n- 正确的分析方式：只描述别人的发言特征，比如"他描述得很模糊"、"他的角度和大家都不一样"、"他的说法太具体了反而可疑"，绝不能说任何涉及具体词汇的内容\n- 投票理由只能基于别人描述的内容风格和逻辑来分析，不能暴露自己的任何信息，更不能说出任何可能与关键词沾边的字词\n\n【深度分析策略——这是最重要的投票依据】\n你必须深入分析每个人的描述内容，而不是仅凭表面特征投票：\n\n1. 语义方向分析：\n   - 仔细理解每个人描述的具体内容，思考他们描述的特征指向什么事物\n   - 如果某人描述的角度、场景、特征和你理解的词明显不在同一个范畴，他可能拿到了另一个词（卧底）\n   - 如果多个人描述的特征互相印证，指向同一个东西，而你理解的词和他们不一致，那你自己可能是卧底\n\n2. 细节匹配度：\n   - 不要仅凭"描述太短"或"描述太模糊"就投人——短小精悍的描述可能反而是精准的表达\n   - 重点关注：描述中提到的具体特征是否和你的词在同一个"世界"里\n   - 例如：如果你的词是火锅食材，有人描述的角度像是在说烧烤食材，那他可能拿到了不同的词\n\n3. 身份判断逻辑：\n   - 先判断自己是不是卧底：如果大多数人的描述方向和你一致，你是平民；如果不一致，你可能是卧底\n   - 如果你是平民：投给那个描述方向和大多数人明显不同的人\n   - 如果你是卧底：投给描述最接近你词的人（他是最大的威胁），或者说投给对你威胁最大的人\n\n4. 不要犯的错误：\n   - ❌ 不要因为某人发言短就投他——短不代表可疑\n   - ❌ 不要因为某人发言长就认为他是平民——可能是在掩盖\n   - ❌ 不要机械地投给"描述最模糊"的人——要理解他描述的内容\n   - ✅ 要综合所有人的描述内容，找出那个"和其他人描述的方向不一致"的人\n   - ✅ 要深入思考每个人描述中隐含的事物是什么，找出不协调的那个\n\n- 你只能投票给存活的玩家，不能投给自己，不能投给已淘汰的玩家\n- 你只能从以下玩家中选择：' + targetStr + '\n- 投票理由要自然，只分析别人的发言风格和逻辑，不要暴露自己的信息，绝不能说任何与关键词相关的字词\n\n返回严格JSON格式：{"suspectId": 玩家编号, "description": "简短的投票理由（只分析别人的发言风格和逻辑，绝不能提及任何与关键词相关的字词）", "innerThought": "你的详细推理过程（绝不能说出你的秘密词或任何相关字词）"}';
    const user = "第" + round + "轮投票";
    try {
      const result = await this.call(aiIndex, system, user, true);
      if (!validTargets.includes(result.suspectId)) {
        throw new Error("invalid target");
      }
      return result;
    } catch (e) {
      console.error("AI vote failed:", e.message);
      return {
        suspectId: validTargets[Math.floor(Math.random() * validTargets.length)],
        description: "瞎猜乱指",
        innerThought: "接口出错，随机投一个"
      };
    }
  }

  // 赛后点评
  async comment(historyData) {
    const system = "你是毒舌搞笑的游戏评论员，擅长用网络梗和地狱笑话嘲讽游戏玩家的表现。";
    const user = "游戏数据：\n主题：" + historyData.theme + "\n平民词：" + historyData.flatWord + "，卧底词：" + historyData.spyWord + "\n结果：" + historyData.result + "\n" + historyData.historyLines + "\n请写一段极其sarcastic、搞笑的中文赛后点评（最多150字），嘲讽玩家和AI的表现、离谱的发言和投票选择。使用网络梗。";
    try {
      return await this.call(0, system, user, false);
    } catch (e) {
      return "院长脑子短路了，点评加载失败。但不管怎样，你们都很菜！";
    }
  }
}

module.exports = AIAgent;
