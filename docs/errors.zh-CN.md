# 错误处理参考（`FactoryError`）

[English](./errors.md) | 简体中文

`@dspws/core` 中所有参数校验、领域约束、事务生命周期、历史追踪、快照编解码与蓝图投影失败均抛出 `FactoryError`，携带机器可读的 `code: FactoryErrorCode`。

## 捕获与判断

```ts
import { editFactory, FactoryError, FactoryErrorCode } from "@dspws/core";

try {
  editFactory(factory, (draft) => {
    // ...
  });
} catch (err) {
  if (err instanceof FactoryError) {
    if (err.code === FactoryErrorCode.OUT_OF_RANGE) {
      // 处理几何跨度或上限越界
    }
    console.error(`[${err.code}]`, err.message);
  } else {
    throw err;
  }
}
```

## 全部 `9` 项错误码说明

| 错误码 | 典型触发原因 |
| --- | --- |
| `BUILDING_REMOVED` | 访问已被拆除或因事务回滚失效的建筑句柄属性/解析器（`handle.isRemoved`、`handle.id`、`handle.kind` 仍可安全读取）。 |
| `INVALID_ARGUMENT` | 参数类型非法、非有限 `Vector3`/`Quaternion`、跨族升级、未知物品/配方/音色/图标 ID、非法 `HistoryOptions`、跨工厂句柄传入 `draft.buildings.*` 或不兼容的建筑组合。 |
| `INVALID_STATE` | 自连接、接入已被占用的带口/槽位/分拣器端、拆除仍有显式连接或堆叠关系的建筑（需先调用 `disconnectAll` / `unstack`）、未选优先输出口却设置四向过滤、向非底层研究站挂分拣器，或操作已 `dispose()` / 失步的 `FactoryHistory`。 |
| `OUT_OF_RANGE` | 超出原版连线距离上限、最大堆叠层数（常规 `8` 层 / 研究站 `15` 层）、堆叠接口公差、有符号 `int8` 偏移（`-128..127`）、格位/槽位/带口下标范围，或监测器/物流站数值区间。 |
| `UNSUPPORTED_BUILDING` | 在 `draft.buildings.add()` 或 `blueprintToFactory()` 中遇到 60 种行星可建造物品之外的 `itemId` 或非法 `modelIndex`。 |
| `INVALID_BLUEPRINT` | `blueprintToFactory()` 遇到多区域蓝图、重复/不连续索引、非法参数/配方/过滤、非法设施配置，或重定位后超出原版摆放限制。 |
| `INVALID_BYTES` | `decodeFactory()` 遇到非法 `"DSPW"` 魔数、不支持版本、缓冲区截断、损坏池索引或 CRC-32 校验失败。 |
| `EDIT_ACTIVE` | 在 `editFactory` 事务未关闭时对同一工厂重入调用 `editFactory()`、`history.undo()`/`redo()`、`diagnoseFactory()`、`encodeFactory()` 或 `cloneFactory()`。 |
| `DRAFT_CLOSED` | 在 `editFactory()` 回调返回或抛错关闭后，继续写入 `FactoryDraft`、`BuildingDraftCollection`、`*Draft` 句柄或 `FixedArrayDraft`。 |

## 事务原子性保证

在 `editFactory(factory, draft => ...)` 中无论抛出 `FactoryError` 还是任意其他异常，此前在同一回调内执行的所有变更都会按 LIFO 完整回滚，工厂状态绝不会停留在半修改状态。
