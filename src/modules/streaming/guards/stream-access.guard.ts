import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthenticatedUser } from 'src/modules/auth/api';
import { User, UserRegistrationStage } from 'src/modules/user';
import { REQUIRE_CONTENT_CREATOR_KEY } from '../decorators/require-content-creator.decorator';

/**
 * Class-level guard for StreamController.
 *
 * - Always: caller must be an application USER (not an ADMIN) and not banned.
 * - When the handler carries @RequireContentCreator(): caller must also have
 *   completed registration and hold the content-creator flag.
 *
 * All checks read the already-resolved request.user (the JWT strategy re-fetches
 * the full row each request), so no extra DB lookup is needed.
 */
@Injectable()
export class StreamAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;

    if (!user || user.subjectType !== 'USER') {
      throw new ForbiddenException(
        'Only application users can access streaming',
      );
    }

    if (user.isBanned) {
      throw new ForbiddenException('Banned users cannot access streaming');
    }

    const requiresCreator = this.reflector.getAllAndOverride<boolean>(
      REQUIRE_CONTENT_CREATOR_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (requiresCreator) {
      const appUser = user as User;
      const isCompleted =
        appUser.registrationStage === UserRegistrationStage.COMPLETED;
      if (!isCompleted || appUser.isContentCreator !== true) {
        throw new ForbiddenException(
          'You must be an approved content creator to broadcast',
        );
      }
    }

    return true;
  }
}
