import {describe,it,expect} from "vitest";
import {computePackageExpiryDate, parseSaleAmount, areAssetSaleDatesValid} from "./assetSale.js";
import {getPackageStatusAt, isRedeemableClientPackage} from "./clientPackages.js";
import {getCertificateStatusAt, isRedeemableCertificate, resolveCertificateStatus} from "./certificates.js";
import {getCertificateSaleSummary} from "./finance.js";

describe("asset sale and availability", () => {
  it("uses explicit template validity and preserves no-term packages", () => {
    expect(computePackageExpiryDate("2026-12-30",30)).toBe("2027-01-29");
    expect(computePackageExpiryDate("2026-12-30",0)).toBe("");
    expect(areAssetSaleDatesValid("2026-12-30","2026-12-29")).toBe(false);
    expect(areAssetSaleDatesValid("2026-12-30","")).toBe(true);
    expect(parseSaleAmount("0")).toBe(0);
    expect(parseSaleAmount("280,25")).toBe(280.25);
    for(const value of ["","bad",null,1.001,-5]) expect(parseSaleAmount(value)).toBeNull();
  });
  it("shows paused or expired packages but never offers them for a debit", () => {
    const date="2026-12-30";
    expect(isRedeemableClientPackage({status:"Пауза",remainingVisits:2},date)).toBe(false);
    expect(getPackageStatusAt({status:"Активен",remainingVisits:2,expiryDate:"29.12.2026"},date)).toBe("Просрочен");
    expect(isRedeemableClientPackage({status:"Активен",remainingVisits:2,expiryDate:"30.12.2026"},date)).toBe(true);
    expect(isRedeemableClientPackage({status:"Активен",remainingVisits:0},date)).toBe(false);
  });
  it("certificates use actual expiry, balance and explicit status", () => {
    const date="2026-12-30";
    const card={status:"Активен",nominal:280,remainingBalance:140,expiryDate:"29.12.2026"};
    expect(getCertificateStatusAt(card,date)).toBe("Просрочен");
    expect(isRedeemableCertificate(card,date)).toBe(false);
    expect(isRedeemableCertificate({...card,expiryDate:"30.12.2026"},date)).toBe(true);
    expect(isRedeemableCertificate({...card,expiryDate:"31.12.2026",status:"Архив"},date)).toBe(false);
    expect(resolveCertificateStatus(140,280,"Архив")).toBe("Архив");
  });
  it("counts sale journal receipts, not an unlinked certificate's nominal", () => {
    const sale={id:1,recordType:"operation",service:"Продажа сертификата",extra:280,payment:"Карта",status:"completed"};
    const stray={...sale,id:2,extra:100};
    const cancelled={...sale,id:3,status:"cancelled"};
    expect(getCertificateSaleSummary([sale,sale,stray,cancelled],[{id:5,saleVisitId:1,nominal:280},{id:6,nominal:400}])).toEqual({income:380,count:2,unlinkedCards:1,unlinkedSales:1});
  });
});
