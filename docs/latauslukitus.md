# Latauslukitus

Lataamo voi pyytää luvan jokaiselle kaapelin kytkennälle. **Lukitus on oletuksena pois päältä myös päivityksen jälkeen.** Voit kokeilla sitä ensin simulaatiotilassa.

## Käyttöönotto

1. Avaa Lataamon hallintapaneeli ylläpitäjänä. Valitse **Lukitus pois · Ota käyttöön** ja vahvista **Ota lukitus käyttöön**. Lataamo pyytää käynnissä olevan latauksen pysäytystä.
2. Kytke auto. Tarkista, että näytöllä lukee **Lataus lukittu** ja että laturin todellinen teho on nolla myös **Heti**-tilassa.
3. Varmista, että kaapeli on omassa autossasi tai vieraasi autossa. Valitse **Salli lataus**. Lataamo jatkaa valitussa tilassa. Älykäs voi odottaa edullisempaa aikaa, ja Pois pysyy pois päältä.
4. Valitse **Lukitse nyt** ja varmista, että lataus pysähtyy. Kokeile vielä irrotusta ja uutta kytkentää. Uuden kytkennän pitää odottaa lupaa. Tapahtumahistoriasta näet, milloin lupa annettiin tai poistui.

Tavallinen ohjausoikeuden saanut käyttäjä voi hyväksyä yhden kytkennän tai lukita latauksen. Lukituksen pysyvä poistaminen edellyttää ylläpitäjän oikeuksia. Asetuspainike on lukituksen vieressä. Pelkkä Vieras-auton tai lataustilan valinta ei anna lupaa.

## Mitä laturilta vaaditaan?

Lataamo ei tunnista auton omistajaa. Se luottaa laturin ilmoitukseen kaapelin irrotuksesta. Lupa päättyy myös laturiyhteyden katketessa tai Lataamon käynnistyessä uudelleen. Jos laturi ei erota taukoa irrotuksesta, lupa voidaan tarvita uudelleen.

- **OCPP** välittää kytkentätiedon ja latauskomennot. Lataamo torjuu valtuutuspyynnöt lukittuna. OCPP-asetusten ID-tunniste on etäkäynnistystä varten. Laturiin sisäänrakennettu kortinlukija ei vielä itsenäisesti avaa Lataamon lukitusta.
- **Home Assistant ‑entiteetit** vaativat latausta ohjaavan kytkimen tai valikon ja kaapelin binäärianturin. Käytä laturin omaa `switch`- tai `select`-entiteettiä. Anturin pitää pysyä päällä myös lataustauon ajan ja sammua kaapelia irrotettaessa. Latausteho ei yksin riitä. Varjotilassa lukitusta ei voi ottaa käyttöön.

### V2C Trydan ja go-eCharger

Valitse **Asetukset → Laturi → Home Assistant -entiteetit**. Keskeytä lataus ennen muutoksia. Tarkista, että kaikki entiteetit kuuluvat samalle laturille.

- **[V2C Trydan](https://www.home-assistant.io/integrations/v2c/)**. Valitse **Pause session** ja sen toiminnoksi **Keskeytä lataus**. Kun kytkin on päällä, lataus on tauolla. Valitse virtarajaksi **Intensity** ja kaapelianturiksi **Connected**. Jätä dynaamisen kuormanhallinnan kytkin ennalleen.
- **[go-eCharger MQTT](https://github.com/syssi/homeassistant-goecharger-mqtt)**. Valitse **Force state**. Aseta latauksen sallivaksi arvoksi `charge` ja keskeyttäväksi arvoksi `dont_charge`. Arvo `neutral` voi sallia latauksen. Valitse virtarajaksi **Requested current** ja kaapelianturiksi **Car connected**.

Nimet voivat vaihdella integraation ja kielen mukaan. Nämä esimerkit on testattu simuloiduilla laitteilla. Varmista pysäytys ja uudelleenkytkennän lukitus omalla laturillasi ennen käyttöä.

**Varmista myös laturin oma kulunvalvonta.** Tarkista valmistajan ohjeista, miten estät vapaan latauksen ja luvattoman käynnistyksen verkkoyhteyden katketessa. Kokeile omalla autolla, pysyykö lataus estettynä myös Lataamon ollessa pois käytöstä. Jos laturi antaa virtaa ilman lupaa, älä luota ohjelmistolukkoon ennen kuin syy on selvillä. [Wallboxin OCPP-ohje](https://support.wallbox.com/en/knowledge-base/ocpp-activation-and-setup-guide/)

## Puhelinilmoitus

Asenna vastaava versio Lataamon Home Assistant ‑integraatiosta ja käynnistä Home Assistant uudelleen. Valitse vain luotettujen käyttäjien puhelimia. Tarkista myös, mitä puhelimen lukitusnäytöltä saa tehdä.

1. Kopioi [approve_phone.yaml](../blueprints/automation/lataamo/approve_phone.yaml) Home Assistantin asetushakemiston kansioon `blueprints/automation/lataamo/`. Lataa automaatiot uudelleen.
2. Luo automaatio pohjasta **Lataamo · Approve charging on a phone**. Valitse Lataamon **Charging access** ‑lukko sekä oman puhelimesi ilmoitustoiminto, esimerkiksi `notify.mobile_app_oma_puhelin`.
3. Kytke auto. Ilmoituksen **Salli lataus** ‑painike on voimassa viisi minuuttia ja koskee vain kyseistä kytkentää. Voit hyväksyä latauksen myöhemminkin hallintapaneelista.

## Erillinen RFID- tai NFC-lukija

Tagit ovat valinnaisia. Ilman niitä annat luvan painikkeella **Salli lataus**. Jos pidät lukituksen pois päältä, lupaa ei tarvita.

Tagien käyttöön tarvitset lukijan, joka lähettää Home Assistantiin `tag_scanned`-tapahtuman, esimerkiksi ESPHome-lukijan. Lataamo saa tagit Home Assistant ‑yhteytensä kautta, joten automaatiota ei tarvita.

1. Avaa ylläpitäjänä **Asetukset → Laturi → RFID-tagit** ja valitse **Lisää tagi**.
2. Näytä tagia lukijalle minuutin kuluessa. Kirjoita nimi ja valitse **Tallenna tagi**.
3. Ota lukitus käyttöön etusivulta. Kytke auto ja näytä tagia. Tagi tekee saman kuin **Salli lataus**. Valittu lataustila päättää, milloin lataus alkaa.
4. Tarkista myös, että vieras tagi ei avaa lukkoa.

- Tagin voi näyttää myös enintään kaksi minuuttia ennen kaapelin kytkemistä. Lupa koskee yhtä kytkentää. Tagin näyttäminen uudelleen latauksen aikana ei muuta mitään.
- Tagi toimii vain sillä lukijalla, jolla se lisättiin. Jos poistat lukijan Home Assistantista ja lisäät sen uudelleen, lisää myös tagit uudelleen.
- **Poista** estää uudet hyväksynnät heti. Jos tagi on jo sallinut nykyisen kytkennän, valitse lisäksi **Lukitse nyt**.
- **Tapahtumat & ilmoitukset** näyttää, kenen tagilla lataus sallittiin ja milloin tagi torjuttiin. Lataamo näyttää tunnisteesta vain neljä viimeistä merkkiä. Tunnisteet ja nimet jätetään pois kopioitavasta vikaraportista.
- Jos käytät Lataamoa Home Assistantin ulkopuolella, sen käyttöoikeustunnuksen pitää olla ylläpitäjän. Home Assistant lähettää tagit vain ylläpitäjälle.

**Jos käytössäsi on jo automaatio pohjasta approve_tag.yaml**, poista se, kun olet lisännyt tagit Lataamoon. Muuten automaatio avaa lukon myös sen jälkeen, kun olet poistanut tagin Lataamosta.

Tunnisteen voi kopioida, joten tunnisteen ja lukijan vertailu ei takaa kortin aitoutta. Pidä Home Assistant ja lukijat vain luotettujen käyttäjien hallinnassa.
