import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRegistrationStage } from 'src/modules/user';
import { StreamAccessGuard } from './stream-access.guard';

function contextFor(user: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => null,
    getClass: () => null,
  } as unknown as ExecutionContext;
}

function guardWith(requiresCreator: boolean): StreamAccessGuard {
  const reflector = {
    getAllAndOverride: jest.fn().mockReturnValue(requiresCreator),
  } as unknown as Reflector;
  return new StreamAccessGuard(reflector);
}

const completedCreator = {
  id: 'u1',
  subjectType: 'USER',
  isBanned: false,
  registrationStage: UserRegistrationStage.COMPLETED,
  isContentCreator: true,
};

describe('StreamAccessGuard', () => {
  describe('baseline USER + not-banned (no creator requirement)', () => {
    const guard = guardWith(false);

    it('rejects a missing user', () => {
      expect(() => guard.canActivate(contextFor(undefined))).toThrow(
        ForbiddenException,
      );
    });

    it('rejects an ADMIN caller', () => {
      const admin = { id: 'a1', subjectType: 'ADMIN', isBanned: false };
      expect(() => guard.canActivate(contextFor(admin))).toThrow(
        ForbiddenException,
      );
    });

    it('rejects a banned user', () => {
      const banned = { id: 'u1', subjectType: 'USER', isBanned: true };
      expect(() => guard.canActivate(contextFor(banned))).toThrow(
        ForbiddenException,
      );
    });

    it('allows a non-banned application user', () => {
      const viewer = { id: 'u1', subjectType: 'USER', isBanned: false };
      expect(guard.canActivate(contextFor(viewer))).toBe(true);
    });
  });

  describe('creator gate (@RequireContentCreator)', () => {
    const guard = guardWith(true);

    it('allows a completed content creator', () => {
      expect(guard.canActivate(contextFor(completedCreator))).toBe(true);
    });

    it('rejects a user who is not a content creator', () => {
      const notCreator = { ...completedCreator, isContentCreator: false };
      expect(() => guard.canActivate(contextFor(notCreator))).toThrow(
        ForbiddenException,
      );
    });

    it('rejects a content creator who has not completed registration', () => {
      const incomplete = {
        ...completedCreator,
        registrationStage: UserRegistrationStage.PASSWORD_SET,
      };
      expect(() => guard.canActivate(contextFor(incomplete))).toThrow(
        ForbiddenException,
      );
    });
  });
});
