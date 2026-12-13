export const STORAGE_POLICY={partialMinAgeMs:48*3600000,derivativeMinAgeMs:30*86400000,warningFreeFraction:.20,criticalFreeFraction:.10,warningFreeBytes:50_000_000_000,criticalFreeBytes:20_000_000_000} as const;
export const CACHE_ID=/^[a-f0-9]{64}$/;
export const PARTIAL_ID=/^([a-f0-9]{64})\.([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.partial$/;
export type CacheKind='clips'|'artwork';
export function capacityStatus(free:number,total:number){
 if(!Number.isFinite(free)||!Number.isFinite(total)||total<=0||free<0||free>total)return 'unavailable';
 if(free/total<=STORAGE_POLICY.criticalFreeFraction||free<=STORAGE_POLICY.criticalFreeBytes)return 'critical';
 if(free/total<=STORAGE_POLICY.warningFreeFraction||free<=STORAGE_POLICY.warningFreeBytes)return 'warning';
 return 'healthy';
}
export function classifyCacheEntry(input:{name:string;directory:boolean;unsafe:boolean;modifiedAt:number;now:number;locked:boolean}){
 if(input.unsafe)return 'protected_unsafe_path';
 if(!input.directory)return 'protected_unknown_or_lock';
 if(input.locked)return 'protected_active_or_unresolved_lock';
 if(!Number.isFinite(input.modifiedAt)||input.modifiedAt>input.now)return 'protected_invalid_timestamp';
 if(PARTIAL_ID.test(input.name))return input.now-input.modifiedAt>=STORAGE_POLICY.partialMinAgeMs?'quarantine_candidate':'protected_recent_partial';
 if(CACHE_ID.test(input.name))return 'protected_completed_derivative';
 return 'protected_unknown';
}