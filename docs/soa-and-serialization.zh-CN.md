# SoA 列存、二进制快照与原生蓝图投影

[English](./soa-and-serialization.md) | 简体中文

## 1. 零拷贝 SoA 列存视图（`factory.buildings.columns`）

对于 3D 渲染器、空间索引或十万级建筑统计分析，可直接通过 `factory.buildings.columns`（`BuildingColumns`）线性扫描紧凑 TypedArray 列，全程零句柄对象分配：

```ts
const cols = factory.buildings.columns;
const { count, buildingId, itemId, posX, posY, posZ, yaw, recipeId } = cols;

for (let slot = 0; slot < count; slot += 1) {
  const id = buildingId[slot]!;
  const item = itemId[slot]!;
  const x = posX[slot]!;
  const y = posY[slot]!;
  const z = posZ[slot]!;
  void id, item, x, y, z, yaw[slot], recipeId[slot];
}

// O(1) 建筑 ID -> 紧凑槽位下标（不存在返回 -1）
const slot = cols.slotOf(42);
```

### 三层单调版本号
- `cols.revision`：任何结构、几何或配置改动均递增。
- `cols.geometryRevision`：仅位置、朝向、倾角、四向形态或堆叠变化时递增（改配方/过滤不变，空间索引与 BVH 可直接跳过重建）。
- `cols.topologyRevision`：仅增删建筑或传送带/带口/槽位连线变化时递增。

所有列访问器均返回精确长度 `[0..count - 1]` 的只读 `.subarray()` 视图，无空洞（拆除采用 swap-remove 紧缩）。

## 2. 二进制快照编解码（`encodeFactory` / `decodeFactory`）

将完整 `Factory` 或过滤后的 `FactoryView` 序列化为带 IEEE CRC-32 校验的 `"DSPW"` v1 未压缩小端序二进制快照：

```ts
import { decodeFactory, encodeFactory } from "@dspws/core";

const bytes = encodeFactory(factory);  // 批量 TypedArray 拷贝（10 万建筑约 ~30 ms）
const restored = decodeFactory(bytes); // 严格校验魔数、版本、边界与 CRC-32
```

- 非常适合浏览器与 Web Worker 间零拷贝转移（`postMessage(bytes, [bytes.buffer])`）、本地缓存或后端存储。
- 魔数错误、截断、池索引损坏或 CRC-32 不匹配会抛出 `FactoryError("INVALID_BYTES")`。

## 3. 原生蓝图无损投影（`blueprintToFactory` / `factoryToBlueprint`）

在 `@dspws/core` 工厂与 `@dspws/blueprint` `Blueprint` 对象间无损互转：

```ts
import { BlueprintLayout, decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import { blueprintToFactory, factoryToBlueprint, SignalIconId } from "@dspws/core";

const bp = factoryToBlueprint(factory, {
  layout: BlueprintLayout.OneIcon,
  icon0: SignalIconId.Gear,
  shortDesc: "熔炉阵列",
});
const text = encodeBlueprint(bp);

const imported = blueprintToFactory(decodeBlueprint(text));
```

- **支持范围**：单区域平面蓝图，覆盖全部 48 类 / 60 种行星建筑。跨区域/多区域蓝图抛出 `FactoryError("INVALID_BLUEPRINT")`，未知或非行星建筑抛出 `FactoryError("UNSUPPORTED_BUILDING")`。
- **原版细节还原**：自动负坐标重定位与平移后 `float32` 精度复检、垂直传送带微坡度规整与导出还原、分拣器双端欧拉角与槽位吸附、四向优先口与物流塔输出端口绑定的两阶段连线后恢复，以及流速监测器 128-int 参数、储物仓/基站格位过滤、炮塔分组与全息信标 UTF-8 文本的完整保留。
