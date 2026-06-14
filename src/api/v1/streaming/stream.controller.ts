import {
  Body,
  Controller,
  Delete,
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

  @Post('streams/:id/recording/publish')
  @HttpCode(200)
  async publishRecording(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.streamService.publishRecording(id, user);
  }

  @Post('streams/:id/recording/unpublish')
  @HttpCode(200)
  async unpublishRecording(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.streamService.unpublishRecording(id, user);
  }

  @Delete('streams/:id/recording')
  @HttpCode(200)
  async deleteRecording(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.streamService.deleteRecording(id, user);
  }

  @Get('streams')
  @ResolvePresignedUrls('thumbnailKey')
  async feed(@Query() filter: FilterStreamDto) {
    return this.streamService.feed(filter);
  }

  // Declared before ':id' so "mine"/"replays" are not captured by the param route.
  @Get('streams/mine')
  @ResolvePresignedUrls('thumbnailKey')
  async mine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() filter: FilterStreamDto,
  ) {
    return this.streamService.mine(user, filter);
  }

  @Get('streams/replays')
  @ResolvePresignedUrls('thumbnailKey')
  async replays(@Query() filter: FilterStreamDto) {
    return this.streamService.replays(filter);
  }

  @Get('streams/:id')
  @ResolvePresignedUrls('thumbnailKey')
  async findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    const stream = await this.streamService.findOne(id);
    const [reactionCounts, recordingUrl] = await Promise.all([
      this.reactionService.getCounts(id),
      this.streamService.resolveRecordingUrl(stream, user),
    ]);
    return { ...stream, reactionCounts, recordingUrl };
  }
}
