import {matchingAppendPilot} from './teacher-matching-append-pilot.mjs';
import { privatePng } from '../packages/test-content/worker-private-image.mjs';
import { createCabinetApi } from './teacher-cabinet-api.mjs';
import { createWorkerCabinetHandler } from './cloudflare-cabinet.mjs';
import { createTelegramUsernameLookup } from './owner-telegram-profile.mjs';
import { checkTelegramChannel } from './channel-membership.mjs';
import { createClerkRegisterTransport } from './telegram-register-clerk.mjs';
import {assignMatchingInTransaction,assignOwnerMixedInTransaction,publishMatchingInTransaction} from './teacher-staging-content.mjs';
import {runMixedStagingAttempt} from './teacher-mixed-attempts.mjs';
import {matchingAttemptSchemaReady} from './teacher-matching-schema.mjs';
import {fail} from '../supabase/functions/univeracademy-api/fault.ts';

const channelInfo=env=>({workerEnabled:Object.getOwnPropertyDescriptor(env??{},'UA_CHANNEL_GATE_ENABLED')?.value==='true'});

function unifiedExamOptions(env){
  if(Object.getOwnPropertyDescriptor(env??{},'UA_UNIFIED_EDITOR_AUTHORING')?.value!=='true'||
    Object.getOwnPropertyDescriptor(env??{},'UA_UNIFIED_EXAMS_ENABLED')?.value!=='true')return {};
  const schema={unified:true};
  return {mixedAttemptEnabled:true,mixedAssignEnabled:true,mixedPublishEnabled:true,
    mixedAttemptPort:runMixedStagingAttempt,
    mixedAssignPort:(tx,actor,input,key)=>assignMatchingInTransaction(tx,actor,input,key,schema),
    mixedOwnerAssignPort:(tx,owner,teacher,group,source,input)=>assignOwnerMixedInTransaction(tx,owner,teacher,group,source,input,schema),
    async mixedPublishPort(tx,actor,input,key){
      if(!await matchingAttemptSchemaReady(tx,schema))fail('MATCHING_SCHEMA_UNAVAILABLE',503);
      return publishMatchingInTransaction(tx,actor,input,key);
    }};
}

// Only the factory is shared. Each fetch owns its database and Clerk resources.
export const cabinet = createWorkerCabinetHandler({
  createApi: (options,env) => createCabinetApi({...options,...matchingAppendPilot(env),...unifiedExamOptions(env),
    earlyCloseEnabled:Object.getOwnPropertyDescriptor(env??{},'UA_ASSIGNMENT_EARLY_CLOSE_ENABLED')?.value==='true',
    openGroupsEnabled:Object.getOwnPropertyDescriptor(env??{},'UA_OPEN_GROUPS_ENABLED')?.value==='true',
    feedbackEnabled:Object.getOwnPropertyDescriptor(env??{},'UA_FEEDBACK_ENABLED')?.value==='true',
    telegramUsername:createTelegramUsernameLookup(env?.UA_TELEGRAM_BOT_TOKEN),channelGate:channelInfo(env),
    checkChannel:username=>checkTelegramChannel({token:env?.UA_TELEGRAM_BOT_TOKEN,username}),
    addClerkEmail:(userId,email)=>createClerkRegisterTransport({secretKey:env?.UA_CLERK_SECRET_KEY,transport:request=>globalThis.fetch(request)}).createEmailAddress(userId,email)}, privatePng),
});
