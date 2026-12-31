// 官方更新与工坊作品分开管理。
import { esc } from '../lib/dom.js';

const PROSE_SHOTS = [
  {
    title: '对白与动作',
    desc: '方头像旁有姓名和动作，下面是台词。只见姓名「台词」时，将「角色对话美化」设为「卡片立绘」。想要图中的方头像，选「全员等大方框」。',
    url: '/art/guide/v21-prose-dialogue-a5cf447166.webp'
  },
  {
    title: '战技与短信',
    desc: '招式有横幅，短信有气泡。战技选「战斗能力演出 → 演出卡片」。看到 <dal_sms> 时，将「正文短信卡片」设为「终端卡片」。',
    url: '/art/guide/v21-prose-battle-b55ea8662f.webp'
  },
  {
    title: '变量更新与状态栏',
    desc: '下方显示时间和地点。图中十香对原主角的好感减 1（▽），对你加 3（△）。若看到 <UpdateVariable>，检查局部正则，将「变量更新」设为「简洁」或「完整」。',
    url: '/art/guide/v21-prose-updates-eac9361c23.webp'
  }
];

const GUIDE_SHOTS = [
  {
    "title": "① 开场建档",
    "desc": "新聊天的第 0 楼可选「自定义开局」或「经典开局」，也能套用「开局模板」。",
    "url": "/art/guide/v19-opening-606d6a6396.jpg"
  },
  {
    "title": "② 剧情推进",
    "desc": "点悬浮球，打开「剧情推进 → 完整路线图」。单击作品看简介，双击进入该作品的路线图。",
    "url": "/art/guide/v19-story-107579ae37.jpg"
  },
  {
    "title": "③ 四糸乃相册",
    "desc": "在小手机的「相册」里选冰芽川四糸乃。未解锁的图可以点「收集线索」查看条件。",
    "url": "/art/guide/v19-album-514ad4ef90.jpg"
  }
];

const PHONE_SHOTS = [
  {
    "title": "① 打开铅笔",
    "desc": "本例有 3 项待赴约。点手机顶栏的小铅笔，再选「剧情 → 约定」。",
    "url": "/art/guide/v20-home-438c0c67d0.png"
  },
  {
    "title": "② 修改约定",
    "desc": "展开要改的约定，把状态改为「已履行」。新版直接点右上角「保存」。",
    "url": "/art/guide/v20-edit-ed95d17499.png"
  },
  {
    "title": "③ 查看剩余日程",
    "desc": "这时还剩 2 项待赴约。月历只列本月有日期的安排，点「全部日程」可看其余记录。",
    "url": "/art/guide/v20-agenda-0845fd4756.png"
  }
];

function examples(shots,ratio) {
  return `
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,224px),1fr));gap:12px">
    ${shots.map(
      item => `
      <figure style="margin:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--surface-2,rgba(0,0,0,0.03))">
        <a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(item.url)}" alt="${esc(item.title)}" loading="lazy" style="display:block;width:100%;aspect-ratio:${ratio};object-fit:contain;background:#121622"></a>
        <figcaption style="padding:9px 11px">
          <strong style="display:block;font-size:13.5px;margin-bottom:3px">${esc(item.title)}</strong>
          <span class="ws-muted" style="font-size:12.5px;line-height:1.5">${esc(item.desc)}</span>
        </figcaption>
      </figure>`,
    ).join('')}
  </div>`;
}

export function renderGuide(root) {
  root.innerHTML = `
    <div class="ws-container ws-narrow" style="padding-top:18px;padding-bottom:36px">
      <section class="ws-panel" style="margin-bottom:18px">
        <div class="ws-panel-head" style="margin-bottom:10px">
          <div>
            <h1 style="margin:0;font-size:21px">约会大作战 · 更新与换卡指南</h1>
            <p class="ws-muted" style="margin:4px 0 0;font-size:13.5px">P-v2.0.6 及更早版本请先换卡。P-v2.1.0 起，后续版本可用卡内「在线更新」。</p>
          </div>
        </div>

        <h2 style="font-size:16px;margin:14px 0 10px">一、从旧卡迁移到 P-v2.1.0</h2>
        <ol style="padding-left:20px;line-height:1.75">
          <li><strong>备份聊天。</strong> 在旧卡里逐个导出要续玩的聊天，保存为 <code>.jsonl</code> 文件。</li>
          <li><strong>导入新版卡。</strong> 《约会大作战P-v2.1.0-Gal》的 PNG 和 JSON 二选一。导入同名内嵌世界书，允许 18 条局部正则和 5 个角色脚本。无需重复挂载备用书。</li>
          <li><strong>接着玩。</strong> 在新版卡里点「导入聊天」，选择刚才的 <code>.jsonl</code>。打开导入的聊天，核对最后一楼的角色状态、小手机短信和动态。</li>
          <li><strong>迁移工坊作品。</strong> 从新版卡打开创意工坊，点「已导入 → 一键迁移同步上一版作品」，核对清单后点「确认迁移」。迁移沿用原勾选，保留旧书，跳过已暂停、已安装和有冲突的作品。</li>
        </ol>
        <p>确认资料齐全前，请保留旧卡、旧世界书和备份。初次游玩请启用酒馆助手 4.11 或以上版本、Regex 和 ST-Prompt-Template，按第 2 步导入后新建聊天。</p>
        <h2 style="font-size:16px;margin:14px 0 0">正文美化样式正常渲染对照</h2>
        <p style="margin:0">点图可放大。若只见原文，先确认酒馆助手、本卡「全息终端与正文演出面板」和 Regex 的 18 条局部正则已启用，再到「小手机 → 设置 → 正文演出与连发合并」核对下列选项。</p>
        ${examples(PROSE_SHOTS, "40/37")}
        <p><strong>以后怎么更新？</strong> P-v2.1.0 已内置独立的第 5 个角色脚本「约战 · 在线更新」。从封面「更多」、酒馆底栏、魔杖或小手机设置打开「在线更新」，点「检查更新」或「选择离线包」，核对版本与改动后确认。更新后卡名和主书名可能保留旧版本号。</p>
        <p><strong>主世界书显示 0 条？</strong> 先清空搜索，等导入完成。若还是 0 条，请先保存草稿，刷新酒馆再重新选卡。条目回来了就可以继续更新。</p>
        <p>若刷新后仍为空，先备份聊天和同名书，再点「角色管理 → 更多… → 导入角色卡的世界书」。这会覆盖同名书。若已有手改或本局资料，请先核对备份，不要直接覆盖。</p>
        <p><strong>需要断网操作。</strong> 在「本地应急管理」中迁移本机有备份的作品。找不到原件备份时，「仅清记录」只移除安装记录，保留现有内容。清除后无法再用该记录还原。</p>
        <p><strong>想退回主卡更新前？</strong> 在原设备的「在线更新」里检查本地备份。回退不会倒放已经走过的剧情。工坊备份书用来还原作品，仍请保留。</p>
        <p><strong>想加更多角色？</strong> 主书的 5 条「本局」预留项对应玩家资料、世界补充设定和前三名角色。打开「剧情推进 → 本局设定」可继续新增角色和词条。</p>
        <p>这里的角色设定和本局专属词条只保存在当前聊天。想跨存档共用，或需要调整插入深度，可从目录底部打开酒馆原生世界书。</p>
        <details class="ws-more">
          <summary>在卡内制作、试装和分享作品</summary>
          <p><strong>先在本机试。</strong> 从封面、酒馆底栏、魔杖「约战终端」或小手机设置打开工坊，点「发布 → 从当前卡提取」，勾选自己改过的内容。也可直接在小手机发送预设、表情、头像和壁纸到发布台。检查好内容再点「本地试装到当前卡」。试装无需登录，草稿保存在当前浏览器。</p>
          <p><strong>组合发布。</strong> 在「组合与文件」里加立绘、场景、音频或奇遇。立绘先拖动视线标记到双眼中央，再标头顶。外链音频播放时需要联网。仅本地试装不会发布到画廊。</p>
          <p><strong>离线带走。</strong> 在「已导入」点「导出本地包」，或在作品页勾选需要的部件后下载。另一台设备在「已导入」或断网时的「本地应急管理」中导入 JSON。「暂停」保留安装记录，启用时不用重新下载。</p>
        </details>
        <h2 style="font-size:16px;margin:14px 0 10px">P-v2.1.0 更新了什么？</h2>
        <p><strong>本局设定跟着聊天走。</strong> 「剧情推进 → 本局设定」只保存到当前聊天，不会自动写回主世界书。你在酒馆里手改的原文会保留。</p>
        <p><strong>开场可自选卷内起始事件。</strong> 新版建档覆盖 8 部作品、85 章、558 幕，提供 1,750 个事件导读。选好章节，展开「起始事件」，再选幕和事件。开局模板也能带上本局词条。</p>
        <p><strong>更新主卡与管理作品分开了。</strong> 5 个角色脚本中，创意工坊可单独停用，不影响在线更新。悬浮球只保留剧情推进、地图、小手机和 Gal 剧场。</p>
        <p><strong>图鉴增至 10 位角色、319 张 CG。</strong> 新增五河琴里和诱宵美九各 32 张。在「小手机 → 相册 → 作弊」输入「嗫告篇帙」或「Ratziel」，可按角色、类型或单张选定解锁范围。「撤回作弊解锁」会保留剧情收集记录。</p>
        <p><strong>停止或超时后能接着写。</strong> 输入框恢复可用，草稿保留。手改变量和超出常规范围的数值按实值显示。未启用模板扩展时，官方条目可用纯文本。TauriTavern 可按本机账号保存连接设置，窄屏操作也更方便。</p>
        <h2 style="font-size:16px;margin:14px 0 10px">P-v2.0.6 更新了什么？</h2>
        <p><strong>改时间不再把衣服改回去。</strong> 用神谕、酒馆助手或手机铅笔改过服装，再修改回复里的时间指令，已保存的服装会保留。只改叙述不会重算好感。</p>
        <p><strong>从封面或小手机设置打开工坊。</strong> 手机自制表情可在私聊和群聊使用。头像、表情、壁纸和手机预设可送到发布台。角色库里的原创角色可以在途中加入空余席位，也可以移出本局。已安装的作品可以暂停、再启用或导出离线包。</p>
        <p><strong>通行码是什么？</strong> 这是创作者登录同一账号、管理作品的凭证。玩卡、热更新、浏览、下载和本地试装都不用登录。首次发布可填昵称生成通行码，或用 Discord 登录。已经用 Discord 发布过作品，请登录原账号再生成备用通行码，以免另建账号。</p>
        <p>通行码只显示一次。请复制保存或下载恢复卡，不要转发。换设备时选「使用已有通行码登录」。在已登录的设备上重新生成后，旧码会失效。</p>
        <h2 style="font-size:16px;margin:14px 0 10px">故事神谕和正文校正</h2>
        <p><strong>时间栏不再遮住剧情。</strong> 时间标题和剧本写在同一行时，Gal 也能读到第一句。如果旧楼原文里还有完整剧本，更新后直接回看即可，不用加点、改换行或重新生成。</p>
        <p><strong>故事神谕是可选插件。</strong> 不安装也能正常游玩。已安装并启用后，在 Gal 底栏点「神谕」，原生聊天沿用酒馆魔杖里的入口。约战小手机仍独立使用。</p>
        <p><strong>变量诊断</strong>　先看建议，再点「将修复应用到状态」。在约战的「变量更新」里可区分神谕「修正」和铅笔「手改」。需要撤销时，请在刷新或继续发言前操作。自动诊断和校正会额外请求模型，按需开启。</p>
        <p><strong>校正剧情</strong>　在「校正 → 去 AI 味」里可把范围设为 Gal 正文。若预设还在剧本外包了一层标签，或自动校正跳过了短句，可用「选段校正」。原稿可以左滑找回。</p>
        <p><strong>选择参考资料</strong>　诊断设置里选「自己挑」，可点「只选约战变量规则」。在问答或剧情参谋里，用「附上约战近况」先把近况放进输入框，改好再发。世界书和角色工坊可按当前人物与地点挑选资料。</p>

        <h2 style="font-size:16px;margin:14px 0 10px">变量显示与剧场操作</h2>
        <p><strong>变量更新看哪里？</strong> 展开正文下方的「变量更新」，或点剧场里的「变量」，可以核对本轮变化和手动修改。到「小手机 → 设置 → 正文演出与连发合并 → 变量更新」可为当前聊天选择简洁、完整或隐藏。隐藏只影响显示。</p>
        <p><strong>想保留本轮记录？</strong> 楼尾的变量卡只展示变化，展开后点「复制本轮更新」即可留存。要重新计算本楼变量，点输入框上方的「重新处理变量」。</p>
        <p><strong>Gal 对白省去了重复的标记。</strong> 模型可以直接写 <code>五河琴里（通讯·微笑）「听得见吗？」</code>，不用每次开口都写一遍服装和站位。旧对白仍能回放，正文没有新增字数限制。</p>
        <p><strong>演出跟着剧情走。</strong> 改进长聊天翻页、回看和雨雪飘樱动画。角色在同一轮换装时，暂回原生聊天也能按说话时的装束看头像。修正双语通讯角色上台、转场前人物提前消失和行中吐槽打断对白的问题。</p>

        <h2 style="font-size:16px;margin:14px 0 10px">开场、变量和常用功能</h2>
        <p><strong>开局看不到变量框架？</strong> 先确认酒馆助手已更新并启用，建议使用 4.11 或以上。卡里已有 MVU 变量框架，无需另装。已有全局或预设版时会等它就绪，避免一轮算两次。</p>
        <p>随卡框架下载失败，恢复网络后点提示重试。若提示全局或预设未就绪，请检查提示所指的脚本，再点提示重新检查。需要排查时，可从「本局实况」复制排障摘要。</p>
        <p><strong>第 1 楼已保存、还没有回复？</strong> 回到开场页点「让 AI 回复」，不用重发开场。本局资料保存在聊天第 1 楼。要修改，请到「剧情推进 → 本局设定」。要沿用这次开局，可在第 0 楼另存开局模板。</p>
        <p><strong>最后一楼没更新怎么办？</strong>　原文里有完整更新块，可以点「重新处理变量」，无需再请求模型。使用额外模型时，点「重试额外模型解析」只重新请求变量。随卡版会先核对结果，失败时保留原文和变量。外部脚本有自己的提示，请以本楼的实际数值为准。</p>
        <p><strong>2.0.1 演出修复</strong>　修正十香等人的眨眼定格、表情残影和换表情时的跳动。琴里换发带、折纸换发型和七罪恢复本相时，头像和立绘会跟随当前装束。同场人物即使暂时没说话，也会留在画面里或候场。更新后可继续原聊天。</p>
        <p><strong>原生聊天与 Gal 剧场</strong>　新开局可勾选剧场模式。已有聊天可从酒馆魔杖里的「约战终端 → Gal 剧场」进入，按 Esc 暂回聊天。回看可搜台词、人物和地点。已移除原话收藏，检查点和分支仍可用。同一张插画出现多次时，重温优先回到最近一次有效场景。</p>
        <p><strong>手机顶栏的铅笔</strong>　可编辑世界、玩家、角色和剧情变量。看清楼层和回复序号，改好后直接点「保存」。点「导出」可复制完整变量、复制本轮更新或导出 JSON。</p>
        <p><strong>待赴约</strong>　正文短信仍进会话，旧短信里自动识别出的邀约也不再计数，无须删聊天。正式约定只算待履行项，手机私聊的邀约仍会单独提醒。月历只看当月，点「全部日程」可核对其余安排。</p>
        <p><strong>手机聊天</strong>　跟随酒馆连接时沿用反向代理和词元偏置，仍可单独设置。拒绝代理授权后草稿保留。可以等对方先开口，长按气泡或点鼠标右键可引用消息。群聊可改群名、管理成员、写公告、解散或删除。</p>
        <p><strong>图鉴</strong>　10 位角色共 319 张图，含园神凛祢的 22 张剧情插画和 8 张手机照片。专用立绘、插画、部分背景和音频首次加载需要联网。</p>
        <p><strong>剧情模式</strong>　事件会随时间、地点和人物行动发生。场记、赴约、前往等行动直接追加到输入框。发送前可以修改或删除，原有草稿会保留。</p>

        <h2 style="font-size:16px;margin:14px 0 10px">在手机里修改约定（旧版界面示例）</h2>
        ${examples(PHONE_SHOTS, "390/844")}
        <details style="margin-top:14px">
          <summary style="cursor:pointer;margin-bottom:10px">开场、路线图与相册示例（旧版界面）</summary>
          ${examples(GUIDE_SHOTS, "16/11")}
        </details>
      </section>

      <section class="ws-panel" style="margin-bottom:18px">
        <h2 style="font-size:16px;margin:0 0 10px">二、复用开局与跨设备备份</h2>
        <ol style="margin:0;padding-left:20px;line-height:1.75;font-size:13.8px">
          <li style="margin-bottom:8px">
            <strong>用原来的设定新开一局</strong><br>
            在第 0 楼封面点「开局模板」，选择「上次开局」或已存槽位。模板只带建档设定。要继续原来的剧情，请打开已导入的聊天。
          </li>
          <li>
            <strong>跨设备 / 换浏览器：一键带走自裁头像与相册解锁进度</strong><br>
            同一台设备同一个浏览器换新卡时，本机自裁头像与 CG 相册解锁记录会自动保留；如果要<strong>换电脑、换手机或清理浏览器缓存</strong>，打开卡内「小手机 → 设置 → 迁移与本地个性化备份」，点「导出个性化备份（头像+相册）」生成 JSON，到新设备点「导入个性化备份」即可完整还原。
          </li>
        </ol>
      </section>

      <section class="ws-panel">
        <h2 style="font-size:16px;margin:0 0 10px">三、30 秒常见异常排障</h2>
        <div style="display:grid;gap:10px;font-size:13.5px;line-height:1.7">
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>1. 导入后 0 楼只有纯文字，没有封面和生命树？</strong><br>
            请启用酒馆助手、卡内终端脚本和 Regex 扩展，允许局部正则，再刷新消息。开场页面只在第 0 楼加载。
          </div>
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>2. 首楼提示词冲到 15 万+ Token，或者后续每轮上下文偏高？</strong><br>
            ① 想使用完整的模板功能，请启用 <strong>ST-Prompt-Template（EJS 模板）</strong>。关闭时，官方原版条目会改用纯文本。手改条目和外挂书里的模板仍需扩展处理。<br>
            ② 如果同时点亮了多卷 <code>[剧情]</code>，可以只保留当前想玩的章节。若酒馆提示世界书预算不足，先检查本轮触发了哪些条目，再按需要调整。<br>
            ③ 进卡后可随时打开「小手机 → 设置 → 关于与排障」，面板会自动体检 EJS、局部正则与常亮章节数。
          </div>
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>3. 一天快过完了，预期的剧情还没出现？</strong><br>
            先在「剧情推进」看当前模式和篇幕。自由攻略和原创支线允许一直按自己的故事玩。想回到原作时再选目标篇幕。<br>
            剧情模式下，先看最后一楼的「变量更新」里日期和时间是否跟上正文。有些幕会持续好几天。如果想推动眼前的事，点「推进一轮」后检查输入框，按自己的想法修改再发送。
          </div>
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>4. 自己改过条目，或者装过工坊作品，该怎么办？</strong><br>
            更新前查看「在线更新」列出的本地改动和工坊占用项。想重新选择作品部件，回「已导入」打开对应的作品。换卡时有冲突的作品会单独列出，原书保留。
          </div>
        </div>
      </section>
    </div>`;
}
