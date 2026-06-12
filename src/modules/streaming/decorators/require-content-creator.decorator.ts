import { SetMetadata } from '@nestjs/common';

export const REQUIRE_CONTENT_CREATOR_KEY = 'require_content_creator';

/**
 * Marks a streaming route as requiring the broadcaster (creator) gate on top of
 * the baseline USER + not-banned check enforced by StreamAccessGuard.
 */
export const RequireContentCreator = () =>
  SetMetadata(REQUIRE_CONTENT_CREATOR_KEY, true);
