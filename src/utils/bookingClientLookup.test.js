import {describe, expect, it} from "vitest";
import {getInlineBookingClient, matchesBookingClientLookup} from "./bookingClientLookup.js";
import {findClientDuplicateCandidates} from "./clientDuplicates.js";

const client = {id: 1, name: "Sample Client", phone: "+48 880 664 401", messageName: "Sam"};

describe("booking client lookup", () => {
  it.each(["880664401", "880 664 401", "+48880664401", "0048 880 664 401", "664401", "Sample Client", "sam"])('matches %s against the existing profile', (query) => {
    expect(matchesBookingClientLookup(client, query)).toBe(true);
  });
  it("matches local Polish storage from an international query without modifying the stored number", () => {
    expect(matchesBookingClientLookup({...client, phone: "880 664 401"}, "+48 880664401")).toBe(true);
  });
  it("does not search masked data or interpret a number from the client name as a phone", () => {
    expect(matchesBookingClientLookup({...client, phone: "+48 880•••401"}, "880401")).toBe(false);
    expect(matchesBookingClientLookup({...client, name: "Guest 123", phone: "88"}, "123")).toBe(false);
    expect(matchesBookingClientLookup(client, "11")).toBe(false);
  });
});

describe("explicit new client details", () => {
  it("accepts a name and optional contact without guessing a country", () => {
    expect(getInlineBookingClient({query: "Sample Client", phone: " 880 664 401 "})).toEqual({name:"Sample Client", phone:"880 664 401"});
    expect(getInlineBookingClient({query: "Guest"})).toEqual({name:"Guest", phone:""});
  });
  it("uses a phone-first search only after the name is explicitly supplied", () => {
    expect(getInlineBookingClient({query: "+353 899496799", name: "New client"})).toEqual({name: "New client", phone: "+353 899496799"});
    expect(getInlineBookingClient({query: "880664401"})).toHaveProperty("error");
  });
  it.each(["664401", "880•••401", "letters880664401"])('rejects invalid phone %s', (phone) => {
    expect(getInlineBookingClient({query: "New client", phone})).toHaveProperty("error");
  });
  it("exposes a blocking duplicate across formatted phones even for a different client name", () => {
    const draft = getInlineBookingClient({query: "New client", phone: "880664401"});
    expect(findClientDuplicateCandidates([client], draft)[0]).toMatchObject({client, isBlocking:true,reasons:["телефон"]});
  });
});
