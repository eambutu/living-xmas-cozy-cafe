import { expect, test } from "@playwright/test";
import { Box3, Vector3 } from "three";
import { ALL_ROOMS } from "../src/generated-content";
import { Model, getSharedShapeGeometry } from "../src/sdk/model";
import { readingWall } from "../src/content/rooms/tavern/Interior";
import { pixelWall } from "../src/content/rooms/arcade/wall";
import { vaultWall } from "../src/content/rooms/basement";
import { dunes } from "../src/content/rooms/beach/Shoreline";
import { tavernLane } from "../src/content/rooms/town-square/scenery";
import { squareLane } from "../src/content/rooms/skating-rink/scenery";

const interiors = { tavern: readingWall, arcade: pixelWall, basement: vaultWall };
const exteriors = { beach: dunes, "town-square": tavernLane, "skating-rink": squareLane };

for (const [slug, build] of Object.entries({ ...interiors, ...exteriors })) {
  test(`${slug} first-person scenery stays outside the playable volume and within mobile budgets`, () => {
    const { minX, maxX, minZ, maxZ } = ALL_ROOMS.find(room => room.slug === slug)!.bounds;
    const playable = new Box3(new Vector3(minX, 0, minZ), new Vector3(maxX, 3, maxZ));
    const model = new Model("holiday");
    build(model);
    const solids: Box3[] = [];
    let triangles = 0;
    for (const [shape, parts] of model.parts) {
      const geometry = getSharedShapeGeometry(shape);
      triangles += parts.length * (geometry.index ?? geometry.attributes.position).count / 3;
      for (const part of parts) solids.push(geometry.boundingBox!.clone().applyMatrix4(part.matrix));
    }
    expect(model.parts.size).toBeLessThanOrEqual(5);
    expect(triangles).toBeLessThan(6000);
    expect(solids.filter(box => box.intersectsBox(playable))).toEqual([]);

    if (slug in interiors) {
      const wall = solids.find(({ min, max }) => min.z > maxZ && min.z < maxZ + 3 &&
        min.x <= minX && max.x >= maxX && min.y <= 0 && max.y > 5);
      expect(wall, "continuous wall beyond the south edge").toBeDefined();
      expect(solids.some(({ min, max }) => min.y > 5 && min.y <= wall!.max.y &&
        min.x <= minX && max.x >= maxX && min.z <= minZ && max.z >= wall!.min.z)).toBe(true);
    } else {
      expect(solids.some(({ min, max }) => min.z > maxZ && min.x < 0 && max.x > 0 && max.y > 1.5),
        "the view beyond the gate or court has a skyline").toBe(true);
    }
  });
}
