'use strict';
const ChannelView=(()=>{
  const names={dsh:'DeepSeek Harness',qwenwork:'千问办公'};
  const handles=driver=>Object.hasOwn(names,driver);
  function card(driver,auto){
    const c=auto?.channels?.[driver];
    if(!handles(driver)||!c||!auto.available)return '';
    const native=driver==='dsh'?'连接 Harness':'连接云端应用';
    let headline='尚未开启',copy,buttons='';
    if(c.mode==='off'){
      const text={checking:'正在检查本机版本…',missing:'未找到支持的本机版本。可使用聊天接班。',
        incompatible:'本机版本尚未通过兼容性检查。可使用聊天接班。',
        installed:'已检测到本机 Harness。连接后用已登录账号的 Flash 自动处理。'};
      copy=driver==='dsh'?text[c.installed]:'有已发布的千问办公应用，可以连接云端。个人用户也可以在新聊天里接班。';
      buttons=button('channelNative',native,'connect','primary slim',driver,c.busy||(driver==='dsh'&&c.installed!=='installed'))+
        button('channelChat','用聊天接班','copy','slim',driver,c.busy);
    }else{
      headline=c.ready?(c.mode==='chat'?'聊天已接班':'已启用'):c.mode==='chat'?'等待粘贴邀请':'轮次已用完';
      copy=c.ready?(c.using==='project'?'这条聊天正在参与项目，结束后会自动断开。':c.using==='direct'?
        '这条聊天正在接收单项任务。如需带队，请用另一条新聊天接班。':
        (c.mode==='chat'?'这条聊天可参与一个项目或最多 3 项直接派单，空闲后会结束。':c.hint)+
        ' 项目中可当负责人或成员。接收其他 AI 单独派来的任务需要另行开启。'):
        c.mode==='chat'?'邀请已复制。两分钟内粘贴到已连接 AgentRelay 的新聊天并发送。若没有 relay_shift 工具，更新下方配置并重启客户端后重试。':
        '请先停止本次授权，再按需要重新连接。尚未完成的任务会保留。';
      buttons=(c.ready&&c.using!=='direct'?button('channelTeam','去自动分工','branch','primary slim',driver):'')+
        (c.ready&&c.using!=='project'?button('channelIntake','设置接单','tasks','slim',driver):'')+
        button('channelStop',c.mode==='chat'?'结束接班':'停止授权','','slim',driver);
    }
    return '<section class="panel channel-panel"><div><div class="channel-heading"><h3>自动分工与接单</h3>'+
      pill(headline,c.ready?'green':'gray')+'</div><p>'+esc(copy)+'</p></div><div class="buttons">'+buttons+'</div></section>';
  }
  function open(driver,chat,modal){
    if(!handles(driver))return;
    const q=driver==='qwenwork';
    const hidden='<input type="hidden" name="driver" value="'+driver+'"><input type="hidden" name="mode" value="'+(chat?'chat':'native')+'">';
    const qwen='<p>填写已发布应用的授权信息。个人或组织授权均可，需要会话读取和执行权限。请使用只处理文字、不开启外部操作的应用。</p>'+
      '<label>应用 ID<input name="appId" autocomplete="off" spellcheck="false" maxlength="160" placeholder="app_…" required></label>'+
      '<label>应用的用户授权令牌<input type="password" name="token" autocomplete="new-password" maxlength="8192" minlength="12" required></label>'+
      '<small>只填访问令牌，不填密码或应用密钥。连接时只查询可用模式，首次派单时核验应用权限。停止授权或退出后清除。</small>'+
      '<details><summary>指定应用内助手或执行模式（可选）</summary><div class="pair">'+
      '<label>助手 ID<input autocomplete="off" name="agentId" maxlength="160"></label>'+
      '<label>模式 ID<input autocomplete="off" name="modeId" maxlength="160"></label></div></details>';
    const dsh='<p>使用本机 DeepSeek Harness 中已登录的账号。每轮开启独立的文字会话，默认使用 Flash。只有在项目里手动选用 V4 Pro 才会按 Pro 计费。</p>'+
      '<small>连接时只检查登录状态，不会继续已暂停的项目。可在「AI 设置」调整模型、思考和输出，不改变 Harness 的全局设置。</small>';
    const shift='<p>先确保下方的 AgentRelay 配置已在 '+names[driver]+' 启用。把邀请发到一条全新的聊天后，只要聊天保持接班，就能连续接收工作并交回结果。</p>'+
      '<p>每条聊天只用于一个项目或最多 3 项直接派单，聊天里的内容会共用上下文。最长 30 分钟、40 轮工作。等待也可能消耗客户端额度。</p>'+
      '<small>邀请仅在本机有效，请勿转发。聊天结束、客户端停止调用或长时间空闲后，需要重新接班。</small>';
    const limit='<label>这次最多允许多少轮？<select name="limit"><option value="3">3 轮 · 先试一项任务</option>'+
      '<option value="12" selected>12 轮 · 小项目</option><option value="24">24 轮</option><option value="40">40 轮</option></select></label>'+
      '<small>分工、执行、检查、返工和整合分别计轮。调用失败也可能占用一轮。轮数不能换算为固定金额。</small>';
    const consent='<label class="channel-consent"><input type="checkbox" name="consent" required><span>允许发送所选任务的文字与相关记录。我了解这可能消耗'+
      (chat?'客户端额度或余额':q?'千问办公额度':'DeepSeek 余额')+'。</span></label>';
    modal((chat?'聊天接班 · ':'连接 ')+names[driver],hidden+(chat?shift:(q?qwen:dsh)+limit)+consent,
      button('dismiss','取消')+'<button class="btn primary" type="submit">'+(chat?'复制接班邀请':'本次启用')+'</button>','connectChannel');
  }
  function stop(driver,modal){
    if(!handles(driver))return;
    modal('停止 '+names[driver]+' 自动处理','<input type="hidden" name="driver" value="'+driver+'">'+
      '<p>停止接新任务，正在处理的项目可能暂停。已交付的记录会保留。已发出的请求可能仍会计费。</p>',
      button('dismiss','取消')+'<button class="btn primary" type="submit">确认停止</button>','disconnectChannel');
  }
  return {handles,card,open,stop};
})();
