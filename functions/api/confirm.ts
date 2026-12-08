import type { Env } from "../../src/env";
import { handleConfirm, sleep } from "../../src/handlers";
import { createResend } from "../../src/resend";

const handle: PagesFunction<Env> = ({ request, env }) =>
  handleConfirm(request, env, { resend: createResend(env.RESEND_API_KEY), now: Date.now, sleep });

export const onRequestGet = handle;
export const onRequestPost = handle;
