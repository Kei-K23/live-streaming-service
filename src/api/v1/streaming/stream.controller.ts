import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ResolvePresignedUrls } from 'src/common/decorators/presigned-urls.decorator';
import { profileImageInterceptorOptions } from 'src/common/utils/file-interceptor.util';
import { AuthenticatedUser, CurrentUser } from 'src/modules/auth/api';
import {
  CreateStreamDto,
  FilterStreamDto,
  ReactionService,
  RequireContentCreator,
  StreamAccessGuard,
  StreamService,
} from 'src/modules/streaming/api';

@Controller({ path: 'streaming', version: '1' })
@UseGuards(StreamAccessGuard)
export class StreamController {
  constructor(
    private readonly streamService: StreamService,
    private readonly reactionService: ReactionService,
  ) {}

  @Post('streams')
  @RequireContentCreator()
  @UseInterceptors(FileInterceptor('thumbnail', profileImageInterceptorOptions))
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() createStreamDto: CreateStreamDto,
  ) {
    return this.streamService.create(user, createStreamDto, file);
  }

  @Post('streams/:id/go-live')
  @RequireContentCreator()
  @HttpCode(200)
  async goLive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.streamService.goLive(id, user);
  }

  @Post('streams/:id/end')
  @HttpCode(200)
  async end(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.streamService.end(id, user);
  }

  @Post('streams/:id/publish-token')
  @RequireContentCreator()
  @HttpCode(200)
  async publishToken(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.streamService.rePublishToken(id, user);
  }

  @Post('streams/:id/viewer-token')
  @HttpCode(200)
  async viewerToken(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.streamService.viewerToken(id, user);
  }

  @Get('streams')
  @ResolvePresignedUrls('thumbnailKey')
  async feed(@Query() filter: FilterStreamDto) {
    return this.streamService.feed(filter);
  }

  // Declared before ':id' so "mine" is not captured by the param route.
  @Get('streams/mine')
  @ResolvePresignedUrls('thumbnailKey')
  async mine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() filter: FilterStreamDto,
  ) {
    return this.streamService.mine(user, filter);
  }

  @Get('streams/:id')
  @ResolvePresignedUrls('thumbnailKey')
  async findOne(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    const [stream, reactionCounts] = await Promise.all([
      this.streamService.findOne(id),
      this.reactionService.getCounts(id),
    ]);
    return { ...stream, reactionCounts };
  }
}
