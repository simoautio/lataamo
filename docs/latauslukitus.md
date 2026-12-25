# Latauslukitus

Lataamo 0.23.0 voi pyytää luvan jokaiselle kaapelin kytkennälle. **Lukitus on oletuksena pois päältä myös päivityksen jälkeen.** Voit kokeilla sitä ensin simulaatiotilassa.

## Käyttöönotto

1. Avaa Lataamon hallintapaneeli ylläpitäjänä. Valitse **Lukitus pois · Ota käyttöön** ja vahvista **Ota lukitus käyttöön**. Lataamo pyytää käynnissä olevan latauksen pysäytystä.
2. Kytke auto. Tarkista, että näytöllä lukee **Lataus lukittu** ja että laturin todellinen teho on nolla myös **Heti**-tilassa.
3. Varmista, että kaapeli on omassa autossasi tai vieraasi autossa. Valitse **Salli lataus**. Lataamo jatkaa valitussa tilassa. Älykäs voi odottaa edullisempaa aikaa, ja Pois pysyy pois päältä.
4. Valitse **Lukitse nyt** ja varmista, että lataus pysähtyy. Kokeile vielä irrotusta ja uutta kytkentää. Uuden kytkennän pitää odottaa lupaa. Tapahtumahistoriasta näet, milloin lupa annettiin tai poistui.

Tavallinen ohjausoikeuden saanut käyttäjä voi hyväksyä yhden kytkennän tai lukita latauksen. Lukituksen pysyvä poistaminen edellyttää ylläpitäjän oikeuksia. Asetuspainike on lukituksen vieressä. Pelkkä Vieras-auton tai lataustilan valinta ei anna lupaa.

## Mitä laturilta vaaditaan?

Lataamo ei tunnista auton omistajaa. Se luottaa laturin ilmoitukseen kaapelin irrotuksesta. Lupa päättyy myös laturiyhteyden katketessa tai Lataamon käynnistyessä uudelleen. Jos laturi ei erota taukoa irrotuksesta, lupa voidaan tarvita uudelleen.

- **OCPP** välittää kytkentätiedon ja latauskomennot. Lataamo torjuu valtuutuspyynnöt lukittuna. OCPP-asetusten ID-tunniste on etäkäynnistystä varten. Laturiin sisäänrakennettu kortinlukija ei vielä itsenäisesti avaa Lataamon lukitusta.
- **Home Assistant ‑entiteetit** vaativat latausta ohjaavan kytkimen ja kaapelin binäärianturin. Anturin pitää pysyä päällä myös lataustauon ajan ja sammua kaapelia irrotettaessa. Latausteho ei yksin riitä. Varjotilassa lukitusta ei voi ottaa käyttöön.

**Varmista myös laturin oma kulunvalvonta.** Tarkista valmistajan ohjeista, miten estät vapaan latauksen ja luvattoman käynnistyksen verkkoyhteyden katketessa. Kokeile omalla autolla, pysyykö lataus estettynä myös Lataamon ollessa pois käytöstä. Jos laturi antaa virtaa ilman lupaa, älä luota ohjelmistolukkoon ennen kuin syy on selvillä. [Wallboxin OCPP-ohje](https://support.wallbox.com/en/knowledge-base/ocpp-activation-and-setup-guide/)

## Puhelinilmoitus

Asenna vastaava versio Lataamon Home Assistant ‑integraatiosta ja käynnistä Home Assistant uudelleen. Valitse vain luotettujen käyttäjien puhelimia. Tarkista myös, mitä puhelimen lukitusnäytöltä saa tehdä.

1. Kopioi [approve_phone.yaml](../blueprints/automation/lataamo/approve_phone.yaml) Home Assistantin asetushakemiston kansioon `blueprints/automation/lataamo/`. Lataa automaatiot uudelleen.
2. Luo automaatio pohjasta **Lataamo · Approve charging on a phone**. Valitse Lataamon **Charging access** ‑lukko sekä oman puhelimesi ilmoitustoiminto, esimerkiksi `notify.mobile_app_oma_puhelin`.
3. Kytke auto. Ilmoituksen **Salli lataus** ‑painike on voimassa viisi minuuttia ja koskee vain kyseistä kytkentää. Voit hyväksyä latauksen myöhemminkin hallintapaneelista.

## Erillinen RFID- tai NFC-lukija

Tarvitset lukijan, joka lähettää Home Assistantiin `tag_scanned`-tapahtuman. Tarkista tapahtuma kehittäjätyökaluista. Tarvitset lukijan laitetunnuksen ja hyväksyttävän tunnisteen tarkan `tag_id`-arvon.

1. Asenna [approve_tag.yaml](../blueprints/automation/lataamo/approve_tag.yaml) samaan kansioon kuin puhelinilmoituksen pohja ja lataa automaatiot uudelleen.
2. Luo automaatio pohjasta **Lataamo · Approve charging with a trusted tag reader**. Valitse lukko, juuri kyseinen lukija sekä hyväksytty tunniste. Tee oma automaatio jokaiselle hyväksytylle lukijan ja tunnisteen yhdistelmälle.
3. Kytke auto, odota lupapyyntöä ja näytä tunnistetta lukijalle. Tarkista myös, että vieras tunniste ei avaa lukkoa.

Pidä Home Assistant ja tapahtumia lähettävät laitteet vain luotettujen käyttäjien hallinnassa. Tunnisteen ja lukijan tunnusten vertailu ei takaa kortin aitoutta.
