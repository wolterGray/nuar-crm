import {describe, expect, it} from "vitest";
import {mobileStockState} from "./mobileInventory.js";

describe("mobile inventory status", () => {
  it("distinguishes unknown from zero and never calls unknown out of stock", () => {
    expect(mobileStockState({stock: null, minStock: 2})).toEqual({needsCheck:true,label:"Нужен пересчёт",status:"unknown"});
    expect(mobileStockState({minStock: 0}).status).toBe("unknown");
    expect(mobileStockState({stock: 0,minStock:0}).status).toBe("out");
  });
  it("uses inventory thresholds and flags shortages", () => {
    expect(mobileStockState({stock: 2,minStock:2}).needsCheck).toBe(true);
    expect(mobileStockState({stock: 3,minStock:2})).toEqual({needsCheck:false,label:"В наличии",status:"ok"});
  });
});
