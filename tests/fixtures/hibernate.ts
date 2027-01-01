import { DurableObject } from "cloudflare:workers";
import worker, { CozyRoomServer as Room, WorldServer as World, type Env } from "../../party/room";

// Keep workerd's actual WebSockets, auto-responses, storage and alarms, but
// discard the PartyServer instance deterministically instead of waiting for GC.
abstract class Fixture<T extends Room | World> extends DurableObject<Env> {
  abstract create(): T;
  server = this.create();
  messages = 0;

  async reset() {
    this.server = this.create();
    return { messages: this.messages, alarm: await this.ctx.storage.getAlarm() };
  }

  fetch(request: Request) { return this.server.fetch(request); }
  setName(name: string) { return this.server.setName(name); }
  alarm() { return this.server.alarm(); }
  webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    this.messages++;
    return this.server.webSocketMessage(ws, data);
  }
  webSocketClose(ws: WebSocket, code: number, reason: string, clean: boolean) {
    return this.server.webSocketClose(ws, code, reason, clean);
  }
  webSocketError(ws: WebSocket, error: unknown) { return this.server.webSocketError(ws, error); }
}

export class CozyRoomServer extends Fixture<Room> {
  create() { return new Room(this.ctx, this.env); }
  worldProfile(id: string, token: string) { return this.server.worldProfile(id, token); }
  kickPlayer(playerId: string, token?: string) { return this.server.kickPlayer(playerId, token); }
}

export class WorldServer extends Fixture<World> {
  create() { return new World(this.ctx, this.env); }
  roomClosed(token: string, switching: boolean) { return this.server.roomClosed(token, switching); }
  isVisitorKicked(visitorId?: string, ipHash?: string) { return this.server.isVisitorKicked(visitorId, ipHash); }
  hashClientIpForRoom(rawIp: string) { return this.server.hashClientIpForRoom(rawIp); }
  admitVisitor(visitorId: unknown, visitorToken: unknown) { return this.server.admitVisitor(visitorId, visitorToken); }
}

type FixtureEnv = {
  CozyRoomServer: DurableObjectNamespace<CozyRoomServer>;
  WorldServer: DurableObjectNamespace<WorldServer>;
} & Env;

export default {
  async fetch(request: Request, env: FixtureEnv) {
    if (new URL(request.url).pathname === "/reset") {
      const room = env.CozyRoomServer.getByName("tavern");
      const world = env.WorldServer.getByName("lobby");
      return Response.json({ room: await room.reset(), world: await world.reset() });
    }
    return worker.fetch(request, env);
  },
};
