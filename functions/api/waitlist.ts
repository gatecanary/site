import type { Env } from "../../src/env";
import { handleSignup, sleep } from "../../src/handlers";
import { createResend } from "../../src/resend";

export const onRequestPost: PagesFunction<Env> = ({ request, env }) =>
  handleSignup(request, env, { resend: createResend(env.RESEND_API_KEY), now: Date.now, sleep });
