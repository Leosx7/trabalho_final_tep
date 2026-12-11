export function businessDay(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
}
export function addCalendarDays(day:string, days:number) {
  const date=new Date(day+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);
}
export function validDueDate(value:unknown):value is string {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const time=Date.parse(value+'T12:00:00Z');return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}
export const DEADLINE_LABELS={completed:'Concluído',unscheduled:'Sem prazo',overdue:'Atrasado',soon:'Vence em breve',on_time:'No prazo'};
export function deadlineState(status:string, dueDate:string|null, today=businessDay()):keyof typeof DEADLINE_LABELS {
  if(status==='concluido')return 'completed';
  if(!dueDate||!validDueDate(dueDate))return 'unscheduled';
  return dueDate<today?'overdue':dueDate<=addCalendarDays(today,7)?'soon':'on_time';
}
export const displayDueDate=(day:string)=>new Date(day+'T12:00:00Z').toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'});
