import { FactoryError, FactoryErrorCode } from "./error.js";
import {
  type BeltAux,
  captureBuildingSnapshot,
  connectEdgeDirect,
  createFactoryStore,
  createFactoryStoreForClone,
  EDGE_KIND,
  type EdgeKind,
  type FactoryStore,
  indexBuildingId,
  KIND_CODE,
  recomputeBeltDerivedState,
  restoreBuildingSnapshotAtSlot,
  setDerivedAddonBeltLink,
  slotOf,
} from "./factory-store.js";

function cloneBeltAux(aux: BeltAux | undefined): BeltAux | undefined {
  if (aux === undefined) {
    return undefined;
  }
  return {
    inputSorterSlots: aux.inputSorterSlots.slice(),
    outputSorterSlots: aux.outputSorterSlots.slice(),
    trafficMonitorSlots: aux.trafficMonitorSlots.slice(),
    cargoSprayCoaterSlots: aux.cargoSprayCoaterSlots.slice(),
    proliferatorSprayCoaterSlots: aux.proliferatorSprayCoaterSlots.slice(),
    pathCache: undefined,
  };
}

/**
 * Creates a completely independent full copy of `source`, preserving `buildingId`, `nextId`,
 * dense slot layout, all connections, stacks, and sparse settings with zero shared memory.
 */
export function cloneFactoryStore(source: FactoryStore): FactoryStore {
  const count = source.count;
  const edgeCount = source.edgeCount;
  const dst = createFactoryStoreForClone(
    count,
    edgeCount,
    source.idToSlot.slice(),
    source.overflowIdToSlot !== null ? new Map(source.overflowIdToSlot) : null,
  );
  dst.nextId = source.nextId;

  if (count > 0) {
    dst.buildingId.set(source.buildingId.subarray(0, count));
    dst.kind.set(source.kind.subarray(0, count));
    dst.itemId.set(source.itemId.subarray(0, count));
    dst.variant.set(source.variant.subarray(0, count));
    dst.posX.set(source.posX.subarray(0, count));
    dst.posY.set(source.posY.subarray(0, count));
    dst.posZ.set(source.posZ.subarray(0, count));
    dst.endPosX.set(source.endPosX.subarray(0, count));
    dst.endPosY.set(source.endPosY.subarray(0, count));
    dst.endPosZ.set(source.endPosZ.subarray(0, count));
    dst.yaw.set(source.yaw.subarray(0, count));
    dst.tilt.set(source.tilt.subarray(0, count));
    dst.flags.set(source.flags.subarray(0, count));
    dst.recipeId.set(source.recipeId.subarray(0, count));
    dst.filterId.set(source.filterId.subarray(0, count));
    dst.beltOutSlot.set(source.beltOutSlot.subarray(0, count));
    dst.beltMainInSlot.set(source.beltMainInSlot.subarray(0, count));
    dst.stackBottomSlot.set(source.stackBottomSlot.subarray(0, count));
    dst.stackTopSlot.set(source.stackTopSlot.subarray(0, count));
    dst.sparseIndex.set(source.sparseIndex.subarray(0, count));
    dst.beltExplicitYaw.set(source.beltExplicitYaw.subarray(0, count));
  }

  if (edgeCount > 0) {
    dst.edgeKind.set(source.edgeKind.subarray(0, edgeCount));
    dst.edgeFromSlot.set(source.edgeFromSlot.subarray(0, edgeCount));
    dst.edgeToSlot.set(source.edgeToSlot.subarray(0, edgeCount));
    dst.edgeFromIndex.set(source.edgeFromIndex.subarray(0, edgeCount));
    dst.edgeToIndex.set(source.edgeToIndex.subarray(0, edgeCount));
    dst.edgeOffset.set(source.edgeOffset.subarray(0, edgeCount));
  }

  const sb = source.beltPool;
  if (sb.count > 0) {
    const cap = Math.max(16, sb.count);
    const ownerSlot = new Int32Array(cap);
    const inBeltSlots = new Int32Array(cap * 3);
    const inBeltEdges = new Int32Array(cap * 3);
    const outEdgeId = new Int32Array(cap);
    const inPortBuildingSlot = new Int32Array(cap);
    const inPortIndex = new Int8Array(cap);
    const inPortEdgeId = new Int32Array(cap);
    const outPortBuildingSlot = new Int32Array(cap);
    const outPortIndex = new Int8Array(cap);
    const outPortEdgeId = new Int32Array(cap);
    if (sb.count < cap) {
      ownerSlot.fill(-1, sb.count);
      inBeltSlots.fill(-1, sb.count * 3);
      inBeltEdges.fill(-1, sb.count * 3);
      outEdgeId.fill(-1, sb.count);
      inPortBuildingSlot.fill(-1, sb.count);
      inPortIndex.fill(-1, sb.count);
      inPortEdgeId.fill(-1, sb.count);
      outPortBuildingSlot.fill(-1, sb.count);
      outPortIndex.fill(-1, sb.count);
      outPortEdgeId.fill(-1, sb.count);
    }
    dst.beltPool = {
      count: sb.count,
      capacity: cap,
      ownerSlot,
      occupiedEndpoints: new Uint16Array(cap),
      signalIconId: new Uint16Array(cap),
      signalNumber: new Float32Array(cap),
      inBeltCount: new Uint8Array(cap),
      inBeltSlots,
      inBeltEndIndices: new Uint8Array(cap * 3),
      inBeltEdges,
      outEdgeId,
      inPortBuildingSlot,
      inPortIndex,
      inPortEdgeId,
      outPortBuildingSlot,
      outPortIndex,
      outPortEdgeId,
      aux: new Array(cap),
      auxCount: sb.auxCount,
    };
    const db = dst.beltPool;
    db.ownerSlot.set(sb.ownerSlot.subarray(0, sb.count));
    db.occupiedEndpoints.set(sb.occupiedEndpoints.subarray(0, sb.count));
    db.signalIconId.set(sb.signalIconId.subarray(0, sb.count));
    db.signalNumber.set(sb.signalNumber.subarray(0, sb.count));
    db.inBeltCount.set(sb.inBeltCount.subarray(0, sb.count));
    db.inBeltSlots.set(sb.inBeltSlots.subarray(0, sb.count * 3));
    db.inBeltEndIndices.set(sb.inBeltEndIndices.subarray(0, sb.count * 3));
    db.inBeltEdges.set(sb.inBeltEdges.subarray(0, sb.count * 3));
    db.outEdgeId.set(sb.outEdgeId.subarray(0, sb.count));
    db.inPortBuildingSlot.set(sb.inPortBuildingSlot.subarray(0, sb.count));
    db.inPortIndex.set(sb.inPortIndex.subarray(0, sb.count));
    db.inPortEdgeId.set(sb.inPortEdgeId.subarray(0, sb.count));
    db.outPortBuildingSlot.set(sb.outPortBuildingSlot.subarray(0, sb.count));
    db.outPortIndex.set(sb.outPortIndex.subarray(0, sb.count));
    db.outPortEdgeId.set(sb.outPortEdgeId.subarray(0, sb.count));
    if (sb.auxCount > 0) {
      let remaining = sb.auxCount;
      for (let i = 0; i < sb.count && remaining > 0; i += 1) {
        const aux = sb.aux[i];
        if (aux !== undefined) {
          db.aux[i] = cloneBeltAux(aux);
          remaining -= 1;
        }
      }
    }
  }

  const ss = source.sorterPool;
  if (ss.count > 0) {
    const cap = Math.max(16, ss.count);
    dst.sorterPool = {
      count: ss.count,
      capacity: cap,
      ownerSlot: new Int32Array(cap).fill(-1),
      inRotX: new Float32Array(cap),
      inRotY: new Float32Array(cap),
      inRotZ: new Float32Array(cap),
      inRotW: new Float32Array(cap),
      outRotX: new Float32Array(cap),
      outRotY: new Float32Array(cap),
      outRotZ: new Float32Array(cap),
      outRotW: new Float32Array(cap),
      inTargetKind: new Uint8Array(cap),
      inTargetSlot: new Int32Array(cap).fill(-1),
      inTargetSubIndex: new Uint8Array(cap),
      inOffset: new Int8Array(cap),
      inEdgeId: new Int32Array(cap).fill(-1),
      outTargetKind: new Uint8Array(cap),
      outTargetSlot: new Int32Array(cap).fill(-1),
      outTargetSubIndex: new Uint8Array(cap),
      outOffset: new Int8Array(cap),
      outEdgeId: new Int32Array(cap).fill(-1),
      nativeSpan: new Uint8Array(cap),
    };
    const ds = dst.sorterPool;
    ds.ownerSlot.set(ss.ownerSlot.subarray(0, ss.count));
    ds.inRotX.set(ss.inRotX.subarray(0, ss.count));
    ds.inRotY.set(ss.inRotY.subarray(0, ss.count));
    ds.inRotZ.set(ss.inRotZ.subarray(0, ss.count));
    ds.inRotW.set(ss.inRotW.subarray(0, ss.count));
    ds.outRotX.set(ss.outRotX.subarray(0, ss.count));
    ds.outRotY.set(ss.outRotY.subarray(0, ss.count));
    ds.outRotZ.set(ss.outRotZ.subarray(0, ss.count));
    ds.outRotW.set(ss.outRotW.subarray(0, ss.count));
    ds.inTargetKind.set(ss.inTargetKind.subarray(0, ss.count));
    ds.inTargetSlot.set(ss.inTargetSlot.subarray(0, ss.count));
    ds.inTargetSubIndex.set(ss.inTargetSubIndex.subarray(0, ss.count));
    ds.inOffset.set(ss.inOffset.subarray(0, ss.count));
    ds.inEdgeId.set(ss.inEdgeId.subarray(0, ss.count));
    ds.outTargetKind.set(ss.outTargetKind.subarray(0, ss.count));
    ds.outTargetSlot.set(ss.outTargetSlot.subarray(0, ss.count));
    ds.outTargetSubIndex.set(ss.outTargetSubIndex.subarray(0, ss.count));
    ds.outOffset.set(ss.outOffset.subarray(0, ss.count));
    ds.outEdgeId.set(ss.outEdgeId.subarray(0, ss.count));
    ds.nativeSpan.set(ss.nativeSpan.subarray(0, ss.count));
  }

  const ssp = source.splitterPool;
  if (ssp.count > 0) {
    const cap = Math.max(16, ssp.count);
    dst.splitterPool = {
      count: ssp.count,
      capacity: cap,
      stride: 4,
      ownerSlot: new Int32Array(cap).fill(-1),
      portBeltSlots: new Int32Array(cap * 4).fill(-1),
      portDirs: new Uint8Array(cap * 4),
      portEdges: new Int32Array(cap * 4).fill(-1),
      priorityInputPort: new Int8Array(cap).fill(-1),
      priorityOutputPort: new Int8Array(cap).fill(-1),
      priorityPresets: new Uint8Array(cap),
      priorityFilterPresetId: new Uint16Array(cap),
    };
    const dsp = dst.splitterPool;
    dsp.ownerSlot.set(ssp.ownerSlot.subarray(0, ssp.count));
    dsp.portBeltSlots.set(ssp.portBeltSlots.subarray(0, ssp.count * 4));
    dsp.portDirs.set(ssp.portDirs.subarray(0, ssp.count * 4));
    dsp.portEdges.set(ssp.portEdges.subarray(0, ssp.count * 4));
    dsp.priorityInputPort.set(ssp.priorityInputPort.subarray(0, ssp.count));
    dsp.priorityOutputPort.set(ssp.priorityOutputPort.subarray(0, ssp.count));
    dsp.priorityPresets.set(ssp.priorityPresets.subarray(0, ssp.count));
    dsp.priorityFilterPresetId.set(ssp.priorityFilterPresetId.subarray(0, ssp.count));
  }

  const copySlotPool = (src: typeof source.labPool) => {
    const cap = Math.max(16, src.count);
    const out = {
      count: src.count,
      capacity: cap,
      ownerSlot: new Int32Array(cap).fill(-1),
      slotSorterSlots: new Int32Array(cap * 12).fill(-1),
      slotDirs: new Uint8Array(cap * 12),
      slotEdges: new Int32Array(cap * 12).fill(-1),
    };
    if (src.count > 0) {
      out.ownerSlot.set(src.ownerSlot.subarray(0, src.count));
      out.slotSorterSlots.set(src.slotSorterSlots.subarray(0, src.count * 12));
      out.slotDirs.set(src.slotDirs.subarray(0, src.count * 12));
      out.slotEdges.set(src.slotEdges.subarray(0, src.count * 12));
    }
    return out;
  };

  if (source.labPool.count > 0) dst.labPool = copySlotPool(source.labPool);
  if (source.productionPool.count > 0) dst.productionPool = copySlotPool(source.productionPool);

  const sdp = source.depotPool;
  if (sdp.count > 0) {
    const cap = Math.max(16, sdp.count);
    const base = copySlotPool(sdp);
    dst.depotPool = {
      ...base,
      bannedCount: new Uint8Array(cap),
      cellCount: new Uint8Array(cap),
      cellFilters: new Uint16Array(cap * 60),
    };
    dst.depotPool.bannedCount.set(sdp.bannedCount.subarray(0, sdp.count));
    dst.depotPool.cellCount.set(sdp.cellCount.subarray(0, sdp.count));
    dst.depotPool.cellFilters.set(sdp.cellFilters.subarray(0, sdp.count * 60));
  }

  const copyPortPool = (src: typeof source.tankPool) => {
    const cap = Math.max(16, src.count);
    const stride = src.stride;
    const out = {
      count: src.count,
      capacity: cap,
      stride,
      ownerSlot: new Int32Array(cap).fill(-1),
      portBeltSlots: new Int32Array(cap * stride).fill(-1),
      portDirs: new Uint8Array(cap * stride),
      portEdges: new Int32Array(cap * stride).fill(-1),
    };
    if (src.count > 0) {
      out.ownerSlot.set(src.ownerSlot.subarray(0, src.count));
      out.portBeltSlots.set(src.portBeltSlots.subarray(0, src.count * stride));
      out.portDirs.set(src.portDirs.subarray(0, src.count * stride));
      out.portEdges.set(src.portEdges.subarray(0, src.count * stride));
    }
    return out;
  };

  if (source.tankPool.count > 0) dst.tankPool = copyPortPool(source.tankPool);
  if (source.fractionatorPool.count > 0)
    dst.fractionatorPool = copyPortPool(source.fractionatorPool);

  const smp = source.monitorPool;
  if (smp.count > 0) {
    const cap = Math.max(16, smp.count);
    dst.monitorPool = {
      count: smp.count,
      capacity: cap,
      ownerSlot: new Int32Array(cap).fill(-1),
      targetBeltSlot: new Int32Array(cap).fill(-1),
      offset: new Int8Array(cap),
      targetCargoBytes: new Int32Array(cap),
      periodTicks: new Uint16Array(cap),
      comparison: new Uint8Array(cap),
      warningTrigger: new Uint8Array(cap),
      speakerTrigger: new Uint8Array(cap),
      passColor: new Uint8Array(cap),
      failColor: new Uint8Array(cap),
      toneId: new Uint8Array(cap),
      volume: new Uint8Array(cap),
      soundPitch: new Uint8Array(cap),
      repeatSound: new Uint8Array(cap),
      soundLength: new Int32Array(cap),
      warningIconId: new Uint16Array(cap),
      innerFalloff: new Uint16Array(cap),
      outerFalloff: new Uint16Array(cap),
      sandboxMode: new Uint8Array(cap),
      digitalSignalChannel: new Uint16Array(cap),
    };
    const dmp = dst.monitorPool;
    dmp.ownerSlot.set(smp.ownerSlot.subarray(0, smp.count));
    dmp.targetBeltSlot.set(smp.targetBeltSlot.subarray(0, smp.count));
    dmp.offset.set(smp.offset.subarray(0, smp.count));
    dmp.targetCargoBytes.set(smp.targetCargoBytes.subarray(0, smp.count));
    dmp.periodTicks.set(smp.periodTicks.subarray(0, smp.count));
    dmp.comparison.set(smp.comparison.subarray(0, smp.count));
    dmp.warningTrigger.set(smp.warningTrigger.subarray(0, smp.count));
    dmp.speakerTrigger.set(smp.speakerTrigger.subarray(0, smp.count));
    dmp.passColor.set(smp.passColor.subarray(0, smp.count));
    dmp.failColor.set(smp.failColor.subarray(0, smp.count));
    dmp.toneId.set(smp.toneId.subarray(0, smp.count));
    dmp.volume.set(smp.volume.subarray(0, smp.count));
    dmp.soundPitch.set(smp.soundPitch.subarray(0, smp.count));
    dmp.repeatSound.set(smp.repeatSound.subarray(0, smp.count));
    dmp.soundLength.set(smp.soundLength.subarray(0, smp.count));
    dmp.warningIconId.set(smp.warningIconId.subarray(0, smp.count));
    dmp.innerFalloff.set(smp.innerFalloff.subarray(0, smp.count));
    dmp.outerFalloff.set(smp.outerFalloff.subarray(0, smp.count));
    dmp.sandboxMode.set(smp.sandboxMode.subarray(0, smp.count));
    dmp.digitalSignalChannel.set(smp.digitalSignalChannel.subarray(0, smp.count));
  }

  const ssc = source.sprayCoaterPool;
  if (ssc.count > 0) {
    const cap = Math.max(16, ssc.count);
    dst.sprayCoaterPool = {
      count: ssc.count,
      capacity: cap,
      ownerSlot: new Int32Array(cap).fill(-1),
      cargoBeltSlot: new Int32Array(cap).fill(-1),
      proliferatorBeltSlot: new Int32Array(cap).fill(-1),
    };
    dst.sprayCoaterPool.ownerSlot.set(ssc.ownerSlot.subarray(0, ssc.count));
    dst.sprayCoaterPool.cargoBeltSlot.set(ssc.cargoBeltSlot.subarray(0, ssc.count));
    dst.sprayCoaterPool.proliferatorBeltSlot.set(ssc.proliferatorBeltSlot.subarray(0, ssc.count));
  }

  return dst;
}

/**
 * Clones a selected subset of buildings from `source`, validating all IDs upfront with zero side effects.
 * Preserves original `buildingId`s and `source.nextId`, retains only internal edges and adjacent
 * stack links whose both endpoints are in selection, and converts disconnected Splitter priorities
 * into preserved priority presets.
 */
export function cloneFactoryStoreSelection(
  source: FactoryStore,
  buildingIds: readonly number[],
): FactoryStore {
  if (!Array.isArray(buildingIds)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Selection must be an array of building IDs.",
    );
  }

  const seenMask = new Uint8Array(source.count);
  const selectedSrcSlots: number[] = [];

  for (let i = 0; i < buildingIds.length; i += 1) {
    const id = buildingIds[i];
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `Invalid building ID in selection: ${String(id)}.`,
      );
    }
    const srcSlot = slotOf(source, id);
    if (srcSlot < 0) {
      throw new FactoryError(
        FactoryErrorCode.BUILDING_REMOVED,
        `Selected building ${id} is not present or has been removed.`,
      );
    }
    if (seenMask[srcSlot] === 0) {
      seenMask[srcSlot] = 1;
      selectedSrcSlots.push(srcSlot);
    }
  }

  selectedSrcSlots.sort((a, b) => a - b);

  const dst = createFactoryStore(Math.max(64, selectedSrcSlots.length));
  dst.nextId = source.nextId;

  const srcToDst = new Int32Array(source.count).fill(-1);
  for (let dstSlot = 0; dstSlot < selectedSrcSlots.length; dstSlot += 1) {
    const srcSlot = selectedSrcSlots[dstSlot];
    if (srcSlot === undefined) continue;
    srcToDst[srcSlot] = dstSlot;
    const snap = captureBuildingSnapshot(source, srcSlot);
    restoreBuildingSnapshotAtSlot(dst, snap, dstSlot);
    indexBuildingId(dst, snap.buildingId, dstSlot);
  }

  for (let dstSlot = 0; dstSlot < selectedSrcSlots.length; dstSlot += 1) {
    const srcSlot = selectedSrcSlots[dstSlot];
    if (srcSlot === undefined) continue;
    const srcBottom = source.stackBottomSlot[srcSlot] ?? -1;
    if (srcBottom >= 0) {
      const dstBottom = srcToDst[srcBottom] ?? -1;
      if (dstBottom >= 0) {
        dst.stackBottomSlot[dstSlot] = dstBottom;
        dst.stackTopSlot[dstBottom] = dstSlot;
      }
    }
  }

  for (let dstSlot = 0; dstSlot < selectedSrcSlots.length; dstSlot += 1) {
    const srcSlot = selectedSrcSlots[dstSlot];
    if (srcSlot === undefined) continue;
    const kindCode = source.kind[srcSlot] ?? 0;
    const srcSIdx = source.sparseIndex[srcSlot] ?? -1;
    if (srcSIdx < 0) continue;

    if (kindCode === KIND_CODE.TrafficMonitor) {
      const targetBelt = source.monitorPool.targetBeltSlot[srcSIdx] ?? -1;
      if (targetBelt >= 0) {
        const dstBelt = srcToDst[targetBelt] ?? -1;
        if (dstBelt >= 0) {
          setDerivedAddonBeltLink(dst, dstSlot, "monitor", dstBelt);
        }
      }
    } else if (kindCode === KIND_CODE.SprayCoater) {
      const cargoBelt = source.sprayCoaterPool.cargoBeltSlot[srcSIdx] ?? -1;
      if (cargoBelt >= 0) {
        const dstCargo = srcToDst[cargoBelt] ?? -1;
        if (dstCargo >= 0) {
          setDerivedAddonBeltLink(dst, dstSlot, "cargo", dstCargo);
        }
      }
      const prolifBelt = source.sprayCoaterPool.proliferatorBeltSlot[srcSIdx] ?? -1;
      if (prolifBelt >= 0) {
        const dstProlif = srcToDst[prolifBelt] ?? -1;
        if (dstProlif >= 0) {
          setDerivedAddonBeltLink(dst, dstSlot, "proliferator", dstProlif);
        }
      }
    }
  }

  const savedSplitterStates: {
    dstSlot: number;
    priorityInputPort: number;
    priorityOutputPort: number;
    priorityFilterId: number;
    priorityPresets: number;
    priorityFilterPresetId: number;
  }[] = [];

  for (let dstSlot = 0; dstSlot < selectedSrcSlots.length; dstSlot += 1) {
    const srcSlot = selectedSrcSlots[dstSlot];
    if (srcSlot === undefined || (source.kind[srcSlot] ?? 0) !== KIND_CODE.Splitter) continue;
    const srcSIdx = source.sparseIndex[srcSlot] ?? -1;
    const dstSIdx = dst.sparseIndex[dstSlot] ?? -1;
    if (srcSIdx < 0 || dstSIdx < 0) continue;

    const ssp = source.splitterPool;
    let priorityIn = ssp.priorityInputPort[srcSIdx] ?? -1;
    let priorityOut = ssp.priorityOutputPort[srcSIdx] ?? -1;
    let priorityFilter = source.filterId[srcSlot] ?? 0;
    let presets = ssp.priorityPresets[srcSIdx] ?? 0;
    let presetFilter = ssp.priorityFilterPresetId[srcSIdx] ?? 0;

    if (priorityIn >= 0) {
      const beltSlot = ssp.portBeltSlots[srcSIdx * 4 + priorityIn] ?? -1;
      if (beltSlot < 0 || (srcToDst[beltSlot] ?? -1) < 0) {
        presets |= 1 << priorityIn;
        priorityIn = -1;
      }
    }
    if (priorityOut >= 0) {
      const beltSlot = ssp.portBeltSlots[srcSIdx * 4 + priorityOut] ?? -1;
      if (beltSlot < 0 || (srcToDst[beltSlot] ?? -1) < 0) {
        const hadExistingPresets = ssp.priorityPresets[srcSIdx] !== 0;
        presets |= 1 << priorityOut;
        if (!hadExistingPresets && presetFilter === 0) {
          presetFilter = priorityFilter;
        }
        priorityOut = -1;
        priorityFilter = 0;
      }
    }

    savedSplitterStates.push({
      dstSlot,
      priorityInputPort: priorityIn,
      priorityOutputPort: priorityOut,
      priorityFilterId: priorityFilter,
      priorityPresets: presets,
      priorityFilterPresetId: presetFilter,
    });
  }

  for (let e = 0; e < source.edgeCount; e += 1) {
    const srcFrom = source.edgeFromSlot[e] ?? -1;
    const srcTo = source.edgeToSlot[e] ?? -1;
    const dstFrom = srcFrom >= 0 ? (srcToDst[srcFrom] ?? -1) : -1;
    const dstTo = srcTo >= 0 ? (srcToDst[srcTo] ?? -1) : -1;
    if (dstFrom < 0 || dstTo < 0) continue;

    const kind = (source.edgeKind[e] ?? 0) as EdgeKind;
    const fromIndex = source.edgeFromIndex[e] ?? 0;
    const toIndex = source.edgeToIndex[e] ?? 0;
    const offset = source.edgeOffset[e] ?? 0;
    let preferred: number | undefined;
    if (kind === EDGE_KIND.BeltToBelt || kind === EDGE_KIND.SorterToBelt) {
      preferred = toIndex;
    } else if (kind === EDGE_KIND.BeltToSorter) {
      preferred = fromIndex;
    }
    connectEdgeDirect(dst, kind, dstFrom, fromIndex, dstTo, toIndex, offset, preferred);
  }

  for (const s of savedSplitterStates) {
    const dstSIdx = dst.sparseIndex[s.dstSlot] ?? -1;
    if (dstSIdx < 0) continue;
    dst.splitterPool.priorityInputPort[dstSIdx] = s.priorityInputPort;
    dst.splitterPool.priorityOutputPort[dstSIdx] = s.priorityOutputPort;
    dst.filterId[s.dstSlot] = s.priorityFilterId;
    dst.splitterPool.priorityPresets[dstSIdx] = s.priorityPresets;
    dst.splitterPool.priorityFilterPresetId[dstSIdx] = s.priorityFilterPresetId;
  }

  for (let dstSlot = 0; dstSlot < dst.count; dstSlot += 1) {
    if ((dst.kind[dstSlot] ?? 0) === KIND_CODE.ConveyorBelt) {
      recomputeBeltDerivedState(dst, dstSlot);
    }
  }

  return dst;
}
