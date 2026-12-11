export const STUDENT_TABS = Object.freeze({
  selfstudy:'通知', roll:'点名', checkin:'签到', material:'教材', bulletin:'留言板',
  countdown:'倒计时', punish:'盲盒', misconduct:'违纪',
});

export function studentTabOrder(order) {
  const configured = Array.isArray(order) ? order.filter(id=>Object.hasOwn(STUDENT_TABS,id)) : [];
  return [...new Set([...configured,...Object.keys(STUDENT_TABS)])];
}

export function studentTabModules(modules) {
  return Object.fromEntries(Object.keys(STUDENT_TABS).map(id=>[id, Number(modules?.[id]) === 0 ? 0 : 1]));
}

export function availableStudentTabs(link, hasOpenRoll) {
  const modules = studentTabModules(link?.modules);
  /* 「签到」是随自习/点名会话临时出现的页签，不是常驻栏目：
     只有真的有进行中的签到时才给学生看。以前写成「配置过顺序就一直显示」，
     会让没在用签到的班级凭空多一个页签，而小助手的设置页里又没有它的开关。 */
  return studentTabOrder(link?.tab_order)
    .filter(id=>modules[id] && (id!=='checkin' || hasOpenRoll));
}
