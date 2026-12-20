export const studentDirectoryPageSize=25;
const directoryPath=/^\/api\/v1\/teacher\/pilot\/groups\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/available-students$/;
export const availableStudentsGroup=path=>directoryPath.exec(path)?.[1];
export const validStudentDirectorySearch=search=>search===''||/^\?after=[0-9]{10}$/.test(search);
const ownerGroupsPath='/api/v1/owner/pilot/groups';
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ownerList=new RegExp('^\\?after=('+uuid+')$');
const ownerDetail=new RegExp('^\\?groupId=('+uuid+')(?:&revision=(0|[1-9][0-9]{0,15})&after=('+uuid+'))?$');
export function ownerGroupsQuery(url,method){
  if(url.pathname!==ownerGroupsPath||!['GET','OPTIONS'].includes(method))return null;
  if(!url.search)return {};
  const list=ownerList.exec(url.search);
  if(list)return {after:list[1]};
  const detail=ownerDetail.exec(url.search);
  if(!detail||(detail[2]&&BigInt(detail[2])>9007199254740991n))return null;
  return {groupId:detail[1],revision:detail[2]??null,after:detail[3]??null};
}
const ownerQuestionsPath='/api/v1/owner/pilot/questions';
const ownerQuestions=new RegExp('^\\?testId=('+uuid+')$');
export const ownerQuestionsTest=url=>url.pathname===ownerQuestionsPath?ownerQuestions.exec(url.search)?.[1]??null:null;
const ownerTelegramPath='/api/v1/owner/pilot/telegram';
const ownerTelegram=new RegExp('^\\?personId=('+uuid+')$');
export const ownerTelegramPerson=url=>url.pathname===ownerTelegramPath?ownerTelegram.exec(url.search)?.[1]??null:null;
export const studentOpenGroupsPath='/api/v1/student/pilot/open-groups';
export function studentOpenGroupsQuery(url,method){
  if(url.pathname!==studentOpenGroupsPath||!['GET','OPTIONS'].includes(method))return null;
  if(!url.search)return {after:null};
  const cursor=ownerList.exec(url.search);
  return cursor?{after:cursor[1]}:null;
}
export function cabinetQueryAllowed(url,method){
  if(url.pathname===studentOpenGroupsPath)return studentOpenGroupsQuery(url,method)!==null;
  if(url.pathname===ownerGroupsPath)return ownerGroupsQuery(url,method)!==null;
  if(url.pathname===ownerQuestionsPath)return ['GET','OPTIONS'].includes(method)&&(method==='OPTIONS'||ownerQuestionsTest(url)!==null);
  if(url.pathname===ownerTelegramPath)return ['GET','OPTIONS'].includes(method)&&(method==='OPTIONS'||ownerTelegramPerson(url)!==null);
  return !url.search||(method==='GET'&&directoryPath.test(url.pathname)&&validStudentDirectorySearch(url.search));
}
