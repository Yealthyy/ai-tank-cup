// 英文页的词表：[原文, 译文]。build.cjs 用它从中文源码生成 arena-en.html，中文页不受影响。
// Word list for the English page. build.cjs applies it to the Chinese sources; the bots are never touched.
module.exports={
page:[
['lang="zh-CN"','lang="en"'],['AI 坦克世界杯 赛场','AI Tank Cup Arena'],['AI 坦克世界杯','AI Tank Cup'],['aria-label="坦克战场"','aria-label="Tank battlefield"'],['aria-label="比赛进度"','aria-label="Match progress"'],
['style="width:78px">暂停','style="width:78px">Pause'],['aria-label="退一帧">‹ 退帧','aria-label="Back one frame">‹ Frame'],['aria-label="进一帧">进帧 ›','aria-label="Forward one frame">Frame ›'],
['¼ 倍','¼×'],['½ 倍','½×'],['原速','1×'],['2 倍','2×'],['全屏','Full screen'],['声音：开','Sound: on'],
['谁上场，怎么打','Who plays, and how'],['恢复正式阵容','Official line-up'],['场地','Arena'],['正式地图','Official map'],['换一张','New map'],['轮换出生位','Rotate starts'],['开打','Start'],
['点队名跟拍，点战况回看','Click a team to follow, a line to replay'],['战况','Log'],['换张图再打','New map, play again'],['改阵容','Edit line-up']],
app:[
["'未提供':'',hunt:'追击',camp:'守点',evade:'躲避'","'未提供':'',hunt:'hunting',camp:'holding',evade:'evading'"],
['追着打','Hunt'],['领先就守','Guard a lead'],['抢中间','Take the centre'],['猛攻','All-out attack'],['保命优先','Survive first'],['追猎领先队','Hunt the leader'],['专捡落单的','Pick off strays'],['走外圈','Run the edge'],
['边退边打','Kite'],['贴身混战','Brawl'],['侧面包抄','Flank'],['猛冲','Rush'],['缩着打','Turtle'],['守住位置','Hold position'],['守出生点','Camp at start'],['躲着打','Evade'],['猛打','Aggressive'],['稳着打','Careful'],
['左边绕','Circle left'],['右边绕','Circle right'],['压近打','Close in'],['离远点打','Keep distance'],['贴近打','Hunt up close'],
["ariaLabel:n+'的打法'","ariaLabel:n+' tactics'"],['正式打法','As entered'],['正式比赛的地图','Official map'],["'新地图 #'","'New map #'"],['出生位：第 ${set.pos} 局的站法','Starts: as in game ${set.pos}'],['至少选两支队','Pick at least two'],["'开打'","'Start'"],
['现在是正式赛第一轮第 ${set.pos} 局的阵容、地图和站位。各家浏览器算小数的末位略有差别，打着打着就会分岔，胜负可能和正式赛不同。','This is the line-up, map and starting order of official Round 1, game ${set.pos}. Browsers can differ in the last decimal digit, so the match may drift apart and end differently from the official one.'],
['参赛程序保持原文。换图、换站位、改打法，每次都是一场新比赛，不计入正式成绩。','The entries run exactly as submitted. A new map, new starts or new tactics make it a new match. It does not count as an official result.'],
['各队程序正在就位','Loading the bots'],['没能启动，请换用新版 Edge 或 Chrome 打开','Could not start. Please use a recent Edge or Chrome'],['这一局推演中断了，换张图再试','This match was interrupted. Try another map'],
["' 击毁 '","' destroyed '"],["' 出圈'","' left the zone'"],["' 被自己的反弹炮击毁'","' hit by own ricochet'"],['点一下跟拍，再点回全景','Click to follow, click again for the full view'],
["'击毁 '+(k[i]||0)","'Kills '+(k[i]||0)"],['已出局','Out'],["'已结束'","'Finished'"],["'缩圈中'","'Zone closing'"],['${Math.ceil(60-pos)} 秒后结算','${Math.ceil(60-pos)} s to scoring'],["' / 还在打'","' / live'"],
["'暂停'","'Pause'"],["'重看'","'Replay'"],["'播放'","'Play'"],
['60 秒到，存活队中击毁最多','60 s up: most kills among survivors'],['缩圈后唯一存活','Last one alive in the closing zone'],['只剩这一队','Last team standing'],['同时出局，击毁更多','Out together, more kills'],['同时出局，击毁也一样多','Out together, equal kills'],["'获胜'","'Winner'"],['不分胜负','No winner'],
['电脑在现场推演，画面会慢一些；打完可以原速重看','Computing live, so it runs slower. Replay at full speed afterwards'],["'声音：'+(sound?'开':'关')","'Sound: '+(sound?'on':'off')"]],
broadcast:[
['Hy4 标准版','Hy4 Standard'],['豆包 2.1 Lite','Doubao 2.1 Lite'],["'豆包'","'Doubao'"],["['第一轮','自由编程']","['Round 1','Free code']"],["['第二轮','暂停指挥']","['Round 2','Paused orders']"],["['第三轮','军团协作']","['Round 3','Army']"],
["'AI 坦克世界杯'","'AI Tank Cup'"],["'唯一一局'","'Single game'"],["'第 '+S.r.game+' 局，共 8 局'","'Game '+S.r.game+' of 8'"],["'缩圈中'","'Zone closing'"],["'兵力':'战队'","'Force':'Team'"],
["'被队友击毁'","'hit by teammate'"],["'被自己的反弹炮击毁'","'own ricochet'"],["'出圈'","'left the zone'"],["'击毁'","'Kills'"],["'本局获胜'","'Winner'"],["'第 '+S.r.game+' 局获胜'","'Game '+S.r.game+' winner'"],['　60 秒到，存活队中击毁最多','  60 s up: most kills among survivors'],['　缩圈后唯一存活','  Last one alive in the closing zone']],
kernel:[["label:'离线体验'","label:'Offline demo'"],['程序出错，停车','Bot error, stopped']]};
