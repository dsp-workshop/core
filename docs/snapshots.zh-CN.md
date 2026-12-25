# 二进制快照

[English](./snapshots.md) | 简体中文

`encodeFactory` 与 `decodeFactory` 用于将完整 `Factory` 或过滤后的 `FactoryView` 序列化为带 IEEE CRC-32 校验的 `"DSPW"` v1 未压缩小端序二进制快照。

## 用法

```ts
import { decodeFactory, encodeFactory } from "@dspws/core";

const bytes = encodeFactory(factory);  // 批量 TypedArray 拷贝
const restored = decodeFactory(bytes); // 严格校验魔数、版本、边界与 CRC-32
```

## 特性与约束

- 可通过 `postMessage(bytes, [bytes.buffer])` 在主线程与 Web Worker 间零拷贝传递，省去 JSON 编解码开销，也方便本地缓存和服务端存储。
- 传入 `filterFactory` 创建的 `FactoryView` 时，只序列化视图内的建筑及其内部连线与堆叠。
- 完整保留稳定建筑 ID、ID 分配器高水位（`nextId`，受 `int32` 上限约束）、坐标、朝向、倾角、连线、堆叠、物流塔槽位与端口绑定（含未连带的输出口绑定）、储物仓/基站格位过滤、流速监测器参数、炮塔配置和全息信标 UTF-8 文本。
- 非 `Uint8Array` 输入、魔数错误、不支持的版本、截断、尾部多余字节、池索引越界、超过 `int32` 上限的 ID 或 CRC-32 不匹配会抛出 `FactoryError("INVALID_BYTES")`；在 `editFactory` 事务打开期间调用 `encodeFactory` 会抛出 `FactoryError("EDIT_ACTIVE")`。
