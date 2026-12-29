import {connected} from './collision.js'
import {speeds,gaitIndex} from './fpv_player.js'

export const styles={
  mix:'随机综合巡游',crowd:'随机挤人群压测',chaos:'随机高频折腾（插问＋静音＋断连＋出坑）',
  fast:'随机极速快逛（12–15 min）',deep:'随机深度慢逛（35–45 min）',
  surge50:'随机旺季挤栏杆（50 分钟）'
}

function mulberry32(seed){
  return ()=>{
    let x=seed+=0x6D2B79F5
    x=Math.imul(x^x>>>15,x|1)
    x^=x+Math.imul(x^x>>>7,x|61)
    return ((x^x>>>14)>>>0)/4294967296
  }
}

function surgePit(venue,rand,between){
  const northFirst=rand()<.5
  const legs=[],waypoints=[],events=[]
  let pos=[248.2,36],yaw=180
  // A waypoint describes the interval that starts there. Pivot in place so
  // interpolation never turns a whole corridor walk into a sideways drift.
  function leg(to,seconds,note,crowd_density,heading=yaw,pitch_deg=-8,facing='沿线'){
    const [x_m,y_m]=pos,distance=Math.hypot(to[0]-x_m,to[1]-y_m)
    if(heading!==yaw){
      const point={x_m,y_m,yaw_deg:yaw,pitch_deg:-8,crowd_density:.8,note:'转身',facing:'沿线'}
      legs.push({point,distance:0,seconds:2})
    }
    yaw=heading
    legs.push({point:{x_m,y_m,yaw_deg:yaw,pitch_deg,crowd_density,note,facing},distance,seconds})
    pos=to
  }
  function walk(x,y){
    const heading=(Math.atan2(y-pos[1],x-pos[0])*180/Math.PI+360)%360
    leg([x,y],null,'穿行密集人潮',between(.78,.83),heading)
  }
  function visit(back,rail,aisle,heading){
    if(pos[0]!==back[0]||pos[1]!==back[1])walk(...back)
    leg(back,Math.round(between(35,75)),'前排人墙堵停',between(.88,.96),heading)
    leg(rail,6,'向前挪步',.81)
    const pitch=between(-14,-10)
    leg(rail,Math.round(between(90,160)),'挤到栏杆前看展',between(.48,.60),heading,pitch,'栏杆前')
    leg(aisle,5,'退回人群',.8,heading,pitch)
  }
  visit(pos,[245.25,36],[247.5,36],180)
  const reverse=rand()<.5?Math.floor(rand()*2):-1
  for(const side of [0,1]){
    const north=side===0?northFirst:!northFirst
    const y=north?2.2:69.8
    walk(side?10.4:247.5,y)
    const xs=[between(28,80),between(174,225)]
    if(rand()<.5)xs.splice(1,0,between(98,150))
    if(!side)xs.reverse()
    for(const [i,x] of xs.entries()){
      visit([x,north?1.6:70.4],[x,north?4.1:67.9],[x,y],north?90:270)
      if(!i){
        if(reverse===side)walk(x+(side?-1:1)*between(5,9),y)
        walk(x+(side?1:-1)*between(9,15),y)
        leg(pos,Math.round(between(10,15)),'人潮走停',.88)
      }
    }
    if(!side){
      walk(10.4,y)
      // Stay inside the west gallery until the final exit leg.
      const ys=[between(16,25),between(47,56)]
      for(const wy of north?ys:ys.reverse())visit([9.8,wy],[12.4,wy],[10.4,wy],0)
    }else{
      walk(247.5,y)
      walk(10.4,y)
    }
  }
  walk(10.4,36)
  leg([4,36],5,'穿行密集人潮',.8,180)
  leg(pos,0,'西门出口',.8)

  // Reserve all stops and short moves, then divide the remaining seconds
  // by walking distance. Cumulative rounding keeps the endpoint exact.
  const budget=3000-legs.reduce((sum,l)=>sum+(l.seconds??0),0)
  const length=legs.reduce((sum,l)=>sum+(l.seconds==null?l.distance:0),0)
  const questions=['这些陶俑出土时还带着彩绘吗？','战车的木头都去哪儿了？','怎么看出哪个是军官？',
    '士兵手里原来拿的是什么兵器？','这么多碎片怎么拼回同一个俑？','二号坑的队伍和这里有什么不同？']
  const rounds=legs.filter(l=>l.point.note==='挤到栏杆前看展').length
  let asks=3+Math.floor(rand()*3),remaining=rounds,t=0,walked=0
  for(const {point:p,distance,seconds} of legs){
    const duration=seconds??Math.round(budget*(walked+distance)/length)-Math.round(budget*walked/length)
    if(seconds==null)walked+=distance
    if(distance>duration*1.65||!connected(venue,waypoints.at(-1)||p,p))throw Error('旺季路线无法安全通行')
    const gait=!distance?'STOPPED':distance/duration<.8?'SLOW_WALK':'NORMAL_WALK'
    waypoints.push({...p,t_s:t,gait})
    if(p.note==='前排人墙堵停')events.push({t_s:t+12,kind:'photo_capture'})
    if(p.note==='人潮走停')events.push({t_s:t,kind:'crowd_shuffle',duration_s:duration,crowd_density:p.crowd_density})
    if(p.note==='挤到栏杆前看展'){
      events.push({t_s:t+10,kind:'photo_capture'})
      if(rand()<asks/remaining){
        const [text]=questions.splice(Math.floor(rand()*questions.length),1)
        events.push({t_s:t+28,kind:'user_question',text})
        asks--
      }
      if(remaining%2)events.push({t_s:t+51,kind:'turn_head',duration_s:4,yaw_deg:(p.yaw_deg+between(-29,29)+360)%360})
      if(remaining===3)events.push({t_s:t+76,kind:'remaining_time'})
      remaining--
    }
    t+=duration
  }
  return {waypoints,events,crowd_agents:[]}
}

export function generateRoute(venue,style,seed){
  if(!Object.hasOwn(styles,style)||!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)
    throw Error('请选择策略并输入 0 至 4294967295 的整数种子')
  const rand=mulberry32(seed)
  const between=(l,r)=>Math.round((l+rand()*(r-l))*100)/100
  const surge=style==='surge50'
  const pit=venue.scene_3d.pit_rect,chaos=style==='chaos',dense=style==='crowd'||surge
  const minutes=style==='fast'?[12,15]:style==='deep'?[35,45]:[21,30]
  const duration_s=surge?3000:Math.round(between(...minutes)*60)
  const venue_id=venue.venue_id
  const base={schema_version:'tour_sim.route.v1',venue_id,route_id:'custom_'+venue_id+'_'+style+'_'+seed,
    title:(chaos&&!pit?'随机高频折腾（馆内）':styles[style])+' · '+seed,duration_s,task_profile:{}}
  if(surge&&pit)return {...base,...surgePit(venue,rand,between)}
  const gait=style==='deep'?'SLOW_WALK':style==='fast'?'FAST_WALK':'NORMAL_WALK'
  const stops=[]
  function stop(x_m,y_m,yaw_deg,outside=false){
    stops.push({x_m,y_m,yaw_deg,pitch_deg:pit?between(-16,-5):between(-10,-4),facing:'沿线',note:'',
      crowd_density:dense?between(.85,1):between(.08,.53),outside,weight:between(.6,1.5)})
  }
  if(pit){
    // Turn inside the shared area of adjacent corridors, never cut a corner.
    const [l,n,r,s]=pit,east=between(r+2,r+5),mid=(n+s)/2
    const exit=venue.zones.find(zone=>zone.id==='outside').bounds
    const west=between(exit[2]+1,l-1)
    stop(east,mid,180)
    const north=between(2,n-1),south=between(s+1,venue.bounds_m.depth-2)
    const [first,last]=rand()<.5?[north,south]:[south,north]
    for(const y of [first,last]){
      const xs=[east,between(180,222),between(110,160),between(60,90),between(18,35),west]
      for(const x of y===first?xs:xs.reverse())stop(x,y,y===north?90:270)
      if(y===first){
        stop(west,mid,chaos?180:0)
        if(chaos){stop((exit[0]+exit[2])/2,mid,0,true);stop(west,mid,0)}
      }
    }
    stop(east,mid,180)
  }else{
    const marks=venue.scene_3d.landmarks
    // There is no outside zone in this venue. Traverse the doors in both directions.
    for(let i=0;i<(style==='deep'?6:4);i++){
      for(const mark of i%2?[...marks].reverse():marks)
        stop(mark.x_m+between(-2,2),between(8,12),between(255,285))
    }
  }
  const travel=stops.map((p,i)=>{
    const q=stops[i+1]
    if(!connected(venue,p,q||p))throw Error('第 '+(i+1)+' 段没有安全通道')
    const round=surge?Math.ceil:Math.round
    return q?Math.max(1,round(Math.hypot(p.x_m-q.x_m,p.y_m-q.y_m)/speeds[gaitIndex(gait)])):0
  })
  let rest=duration_s-travel.reduce((a,b)=>a+b,0),weight=stops.reduce((a,b)=>a+b.weight,0)
  const waypoints=[],events=[],crowd_agents=[]
  let t=0
  for(const [i,{weight:w,outside,...p}] of stops.entries()){
    const hold=Math.round(rest*w/weight)
    if(hold<1)throw Error('停留时间不足')
    rest-=hold;weight-=w
    waypoints.push({...p,gait:'STOPPED',t_s:t})
    if(outside)events.push({t_s:t,kind:'detour_outside',duration_s:hold})
    else if(dense){
      crowd_agents.push({id:'group_'+i,t_s:t,duration_s:hold,radius_m:3,x_m:p.x_m,y_m:p.y_m})
      events.push({t_s:t,kind:'crowd_shuffle',duration_s:Math.min(hold,8),crowd_density:.98})
    }
    if(!outside&&i%3===0)events.push({kind:'photo_capture',t_s:t+Math.min(3,hold-1)})
    if(!outside&&(chaos||style==='mix'||style==='deep')&&hold>=8)
      events.push({t_s:t+6,kind:'user_question',text:rand()<.5?'这里有什么看点？':'能再讲讲这件展品吗？'})
    t+=hold
    waypoints.push({...p,gait:travel[i]?gait:'STOPPED',t_s:t})
    t+=travel[i]
  }
  if(chaos)for(let i=18;i+32<duration_s;i+=Math.floor(between(55,85))){
    events.push({t_s:i,kind:'user_command',text:'安静'},
      {t_s:i+10,kind:'user_command',text:'继续讲吧'},
      {t_s:i+21,kind:'network_disconnect',duration_s:8})
  }
  events.sort((a,b)=>a.t_s-b.t_s)
  // The engine consumes only one utterance per second.
  let voice=-1
  for(const e of events)if(e.kind.startsWith('user_'))voice=e.t_s=Math.max(e.t_s,voice+1)
  return {...base,waypoints,events:events.sort((a,b)=>a.t_s-b.t_s),crowd_agents}
}
