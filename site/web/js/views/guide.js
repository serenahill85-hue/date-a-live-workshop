// 普通版的更新、换卡与显示检查。
import { esc } from '../lib/dom.js';

const GUIDE_SHOTS = [
  {
    "title": "① 开场建档",
    "desc": "新聊天的第 0 楼可选「自定义开局」或「经典开局」，也能读取存档。",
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

export function renderGuide(root) {
  root.innerHTML = `
    <div class="ws-container ws-narrow" style="padding-top:18px;padding-bottom:36px">
      <section class="ws-panel" style="margin-bottom:18px">
        <div class="ws-panel-head" style="margin-bottom:10px">
          <div>
            <h1 style="margin:0;font-size:21px">约会大作战 P-v1.9.4 · 更新与换卡指南</h1>
            <p class="ws-muted" style="margin:4px 0 0;font-size:13.5px">修复了新卡导入时世界书变空、部分预设的隐藏注释导致整轮变量更新被跳过的问题。相册收录 7 位角色共 225 张插画（含四糸乃 30 张）。</p>
          </div>
        </div>

        <h2 style="font-size:16px;margin:14px 0 10px">一、在旧卡里更新</h2>
        <p><strong>先看主世界书的条数。</strong> 等导入完成，选中本卡绑定的书并清空搜索。显示 0 条时先保留草稿，刷新酒馆，再重新选卡。条目回来了就可以继续玩。</p>
        <p>若刷新后仍为空，先备份聊天和同名书，再点「角色管理 → 更多… → 导入角色卡的世界书」。这会覆盖同名书。若已有手改或本局资料，请先核对备份，不要直接覆盖。</p>
        <p>普通版 P-v1.9.3 和 P-v1.9.4 的原书都是 259 条。旧版条数可能不同。恢复后再打开「创意工坊 → 已导入」检查更新。世界书正常的玩家只需先备份聊天，再直接热更。</p>
        <p>若显示「工坊入口更新（第 1/2 步）」，先更新入口，等脚本重新加载后再点「完成第 2/2 步主卡更新」。按钮无响应时刷新酒馆页面再进工坊。以工坊显示已同步至 v1.9.4 为准。</p>
        <p><strong>上一轮变量全部显示“已跳过”？</strong> 如果那条回复仍是最后一楼，先确认原文里的更新块完整。更新后点一次「重新处理变量」，再核对时间和人物。若仅部分通过、已手调过数值或后面还有新楼，请先保留存档，在聊天副本里核对。</p>
        <p>新回复若包含重复建档或局部异常，卡片会只跳过无效单条并保留其余有效变量变化，展开楼层「变量更新」即可查看真实保存结果。同楼点酒馆原生「继续生成」会自动合并前段已结算的物品、约定与好感，不再冲掉前段进度或手动改过的变量。</p>
        <p>旧卡和绑定世界书的名字可能仍带原版本号。热更新默认保留本局 5 槽、当前章节开关与你改过的官方条目正文；若希望全量对齐官方新版世界书，可在更新前勾选「覆盖手改过的官方条目，强制同步最新世界书」（原手改内容会自动存为停用的 <code>[手改留档]</code> 备份，自建撞号条目自动顺延编号保留）。</p>
        <p>直接导入新卡时，PNG 与 JSON 二选一。导入同名的 259 条世界书，启用 16 条局部正则和 4 个角色脚本。已经导入内嵌书的玩家不用再挂第二份独立书。</p>
        <h2 style="font-size:16px;margin:14px 0 10px">这一版游玩时有什么变化？</h2>
        <p><strong>剧情模式</strong>下，本幕事件可以随着时间、地点和人物行动自然发生，无需先点推进。时间过去不代表这幕已经结束。你仍可以留在日常、改变事件走向，或在分歧处直接用正文做选择。</p>
        <p><strong>变量更新</strong>里，短结果靠右，写不下会另起一行，长段落从字段名下方对齐。点开整卡明细可以查看单项。</p>
        <p><strong>小手机</strong>仍会保存正文里的来信，不再重复亮未读红点。长按气泡或用鼠标右键，操作菜单会浮在消息上方或下方。选中的引用、表情和附件会留在输入框上方。连发仍会自动合并。</p>

        <h2 style="font-size:16px;margin:14px 0 10px">开场与面板示例</h2>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,224px),1fr));gap:12px">
          ${GUIDE_SHOTS.map(
            item => `
            <figure style="margin:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--surface-2,rgba(0,0,0,0.03))">
              <a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(item.url)}" alt="${esc(item.title)}" loading="lazy" style="display:block;width:100%;aspect-ratio:16/11;object-fit:contain;background:#121622"></a>
              <figcaption style="padding:9px 11px">
                <strong style="display:block;font-size:13.5px;margin-bottom:3px">${esc(item.title)}</strong>
                <span class="ws-muted" style="font-size:12.5px;line-height:1.5">${esc(item.desc)}</span>
              </figcaption>
            </figure>`,
          ).join('')}
        </div>
      </section>

      <section class="ws-panel" style="margin-bottom:18px">
        <h2 style="font-size:16px;margin:0 0 10px">二、换卡时怎么保留旧资料</h2>
        <ol style="margin:0;padding-left:20px;line-height:1.75;font-size:13.8px">
          <li style="margin-bottom:8px">
            <strong>迁聊天记录 + 变量 + 小手机短信（只需 1 个 <code>.jsonl</code> 文件）</strong><br>
            在旧版角色卡打开酒馆左下角菜单点「导出聊天 (<code>.jsonl</code>)」，切换到新版角色卡后点「导入聊天」。打开导入的聊天，核对末楼的角色状态、小手机短信和动态。确认资料齐全前请保留旧卡与备份。
          </li>
          <li style="margin-bottom:8px">
            <strong>复用开局建档资料与创意工坊扩展</strong><br>
            想用老设定新开一局时，直接在 0 楼封面点「读取存档」即可载入「上次开局」或已存槽位；若旧档导入过工坊原创精灵或多角色世界书，打开工坊顶部「已导入」即可查看或一键补齐。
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
            请确认 SillyTavern 已安装并启用 <strong>Tavern Helper（酒馆助手）</strong> 与 <strong>Regex</strong> 扩展，且在正则面板勾选了「允许局部正则」，然后点消息刷新或重开一段新对话。
          </div>
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>2. 首楼提示词冲到 15 万+ Token，或者后续每轮上下文偏高？</strong><br>
            ① 确认已安装并启用 <strong>ST-Prompt-Template（EJS 模板）</strong>，否则战斗能力档和部分剧情的条件可能不生效，提示词里可能出现模板原文。<br>
            ② 如果同时点亮了多卷 <code>[剧情]</code>，可以只保留当前想玩的章节。若酒馆提示世界书预算不足，先检查本轮触发了哪些条目，再按需要调整。<br>
            ③ 进卡后可随时打开「小手机 → 设置 → 关于与排障」，面板会自动体检 EJS、局部正则与常亮章节数。
          </div>
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>3. 一天快过完了，预期的剧情还没出现？</strong><br>
            先在「剧情推进」看当前模式和篇幕。自由攻略和原创支线允许一直按自己的故事玩。想回到原作时再选目标篇幕。<br>
            剧情模式下，先看最后一楼的「变量更新」里日期和时间是否跟上了正文。有些幕会持续好几天，不会到点自动切幕。如果你想引出眼前的事，可以在场记写「让本幕已具备条件的事件自然发生，留给我回应」，点「附带至下次发言」。不用每轮都点。
          </div>
          <div style="padding:10px 12px;border:1px solid var(--line);border-radius:8px">
            <strong>4. 自己改过世界书条目，点工坊热更会被覆盖吗？还原旧世界书后还能再热更吗？</strong><br>
            ① 工坊默认保留你改过正文或触发词的官方条目（新版另存至 <code>约战创意工坊·备份（勿删）</code> 中的 <code>[ota-official-new]</code>）；若想全量用官方新版覆盖，勾选「覆盖手改过的官方条目，强制同步最新世界书」即可（旧手改会自动在原世界书存为停用的 <code>[手改留档]</code>）；<br>
            ② 如果你在酒馆里手动换回了旧版世界书，打开工坊顶部「已导入」点「校验 / 重新同步」，即可重新拉取并补齐官方热更。
          </div>
        </div>
      </section>
    </div>`;
}
