import {listStudioRecovery} from '../server/services/studio-recovery';
console.log(JSON.stringify({mode:'read_only',rows:listStudioRecovery(),publicationExecuted:false,cleanupExecuted:false},null,2));
