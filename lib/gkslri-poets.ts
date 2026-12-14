export const kashmiriPoets: Record<string, { urdu: string; label: string }> = {
 'sheikh-noor-ud-din-noorani': {urdu:'شیخ نور الدین نورانی',label:'Nund Rishi · Sheikh-ul-Alam'},
 'lal-ded': {urdu:'لل دید',label:'Lalla · The Vakh tradition'},
 'shams-faqir': {urdu:'شمس فقیر',label:'Shamas Faqir'},
 'samad-mir': {urdu:'صمد میر',label:'Samad Mir'},
 'ahad-zargar': {urdu:'احد زرگر',label:'Abdul Ahad Zargar'},
 'wahab-khar': {urdu:'وہاب کھار',label:'Wahab Khar'},
};
export function isGkslriPoet(entity: any): boolean {
 return !!entity && ['saint_poet','traditional_poet','poet','saint'].includes(entity.class || entity.type)
 && (Object.hasOwn(kashmiriPoets,entity.slug) || entity.metadata?.gkslri === true)
 && entity.isActive !== false && entity.isPublic !== false;
}
