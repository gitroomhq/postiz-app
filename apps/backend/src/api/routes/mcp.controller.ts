import {
  Body,
  Controller,
  Param,
  Post,
  Res,
  Sse,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { MCPService } from '@gitroom/nestjs-libraries/mcp/mcp.service';

@ApiTags('MCP')
@Controller('/mcp/:key')
export class MCPController {
  constructor(private _mcpService: MCPService) {}

  @Sse('sse')
  loadSSE(@Param('key') key: string, @Res() response: any) {
    return this._mcpService.loadMessages(key, response);
  }

  @Post('/messages')
  loadMessages(@Param('key') key: string, @Body() body: any) {
    return this._mcpService.handleMessages(key, body);
  }
}
