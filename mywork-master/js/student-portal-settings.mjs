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
  const configured = Array.isArray(link?.tab_order);
  const modules = studentTabModules(link?.modules);
  return studentTabOrder(link?.tab_order)
    .filter(id=>modules[id] && (id!=='checkin' || configured || hasOpenRoll));
}
