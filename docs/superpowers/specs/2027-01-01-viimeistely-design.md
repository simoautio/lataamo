# Lataamon viimeistely

## Miksi

Käyttäjä haluaa Lataamosta selkeämmän, viilatumman ja ammattimaisemman. Sovellus on menossa myös kaverille, joka ei ole nähnyt sitä ennen. Oletus, jota käyttäjä ei ole korjannut: uuden käyttäjän pitää ymmärtää etusivulta, onko auto aamulla valmis, miksi se lataa tai ei lataa ja mitä lataus maksaa.

Tämä suunnitelma kattaa ensimmäisen julkaisun (0.38.0): kaikki, mikä saa nykyisen sovelluksen näyttämään valmiilta. Etusivun uusi järjestys tehdään toisessa julkaisussa (0.39.0), ja sille tulee oma suunnitelma.

## Vaihtoehdot

1. **Viimeistellään nykyinen.** Pieni riski, ja kaikki pysyy paikallaan. Etusivu jää täydeksi.
2. **Viimeistellään ja selkeytetään etusivu.** Sama pohja ja lisäksi rauhallisempi etusivu. Joidenkin tietojen paikka muuttuu. Kaksi julkaisua.
3. **Uusi ulkoasu kaikkialle.** Näkyvin muutos, mutta suurin työ ja riski. Nykyinen ilme on jo siisti.

Käyttäjä valitsi 1:n ja 2:n: ensin viimeistely, sitten etusivu. Erillinen helppo näkymä hylättiin, koska näkymiä on jo kolme.

## Mitä ei tehdä

- Ei uusia toimintoja eikä uusia riippuvuuksia.
- Latauksen ohjaus, suunnittelu, laskenta ja tallennetut tiedot eivät muutu.
- Home Assistantin kohteiden tunnukset ja MQTT-aiheet eivät muutu, joten automaatiot toimivat kuten ennen.
- Lokit ja kopioitava raportti pysyvät englanninkielisinä ja teknisinä. Niistä selvitetään viat.
- Valuutta-asetuksen toiminta ei muutu.
- Epäonnistuminen olisi, jos jokin tieto katoaisi tai tuttu asia olisi vaikeampi löytää kuin nyt.

## Muutokset

### 1. Luvut, hinnat ja ajat

Yksi yhteinen muotoilu kaikkialle, myös Home Assistant -korttiin:

| | Suomeksi | Englanniksi |
|---|---|---|
| Raha | 1,56 € | €1.56 |
| Säästö tai lisäkulu | +1,56 € / −0,40 € | +€1.56 / −€0.40 |
| Hinta | 12,0 snt/kWh | 12.0 c/kWh |
| Energia ja teho | 14,2 kWh, 4,9 kW | 14.2 kWh, 4.9 kW |
| Prosentti | 42 % | 42% |
| Päivä | 5.12. | 5 Dec |
| Kuukausi | joulu 2026 | Dec 2026 |
| Kellonaika | 07.00 | 07:00 |
| Kesto | 2 h 15 min | 2 h 15 min |

- Luku ja yksikkö pysyvät samalla rivillä.
- Nollaa pienempi pyöristyvä luku näkyy nollana, ei muodossa "−0,00".
- Puuttuva arvo on "—".
- Nykyinen tarkkuus säilyy: hinnat yhdellä desimaalilla, erittelyt ja eurot kahdella, energia yhdellä ja latauskerran tiedoissa kahdella.
- Lukukentät hyväksyvät edelleen sekä pilkun että pisteen.

### 2. Yksi nimi joka asialle

| Käytetään | Poistuu |
|---|---|
| Etusivu (Home) | Hallintapaneeli, Kojelauta, Koti |
| Anturi | Sensori |
| Älykäs | Äly |
| Demo | Simulaatiotila, Simulaatio |
| Vain seuranta (Monitoring only) | Varjotila |
| Latauskerta | Istunto, Latausistunto |
| Sähkösopimus (Electricity contract) | Sähkön hinta ja Hinta asetussivun ja käyttöönoton otsikkona |
| Yleiset (General) | Ulkoasu |
| Vianetsintä ja lokit | Lokit |
| Lataustila | Lataustapa, Latausmoodi |
| Akun varaus | Varaustaso |
| Käyttöoikeustunnus | Pääsytunnus, Käyttöoikeustunniste |
| Sovellus | Lisäosa |
| Auto | EV |
| Lataus kotiakusta | Akku-boost |
| Ladataan | Lataa nyt ja Lataa (tilana) |
| Laskelma | Simulaatio toteuman vertailussa |

- Painike ja sen avaama sivu tai ikkuna ovat samannimisiä.
- "Sähkön hinta" jää kaavioon ja korttiin, joissa puhutaan hinnasta eikä sopimuksesta.
- "Power Boost" jää, koska se on laturivalmistajan nimi.
- Asetushaku löytää sivut myös vanhoilla sanoilla.
- Suomenkieliset ohjeet, README ja Home Assistant -kortti käyttävät samoja nimiä.

### 3. Tapahtumat selvällä kielellä

- Tilan vaihtuessa näytetään sama selitys kuin etusivulla, esimerkiksi "Ladataan – Heti-tila" tai "Odottaa – Lataus on pois päältä". Teksti muodostetaan tallennetusta syykoodista, joten myös vanhat tapahtumat näkyvät oikein.
- Asetusmuutoksessa näkyvät asetuksen nimi ja arvot: "Lataustila: Pois → Älykäs". Jos asetukselle ei ole selväkielistä nimeä, lukee "Muita asetuksia muutettiin".
- Jos syykoodia ei tunneta, näytetään pelkkä tila suomeksi.
- Näkyviin ei jää englantia suomenkielisessä käytössä eikä koodin nimiä kummallakaan kielellä.
- Ikkunassa on yksi vierityspalkki kahden sijaan.

### 4. Oletusnimet

Kun nimeä ei ole vaihdettu, "My EV" näkyy muodossa "Oma auto" ja "EV charger" muodossa "Laturi". Tämä koskee vain näyttöä. Tallennettu arvo muuttuu vasta, kun käyttäjä itse antaa nimen. Auton sisäinen tunnus, kuten "(default-ev)", siirtyy nimen vierestä auton lisäasetuksiin. Sitä ei poisteta, koska MQTT-automaatiot voivat tarvita sitä.

### 5. Yläpalkki

- Leveällä näytöllä joka kuvakkeessa on nimi: Tapahtumat, Energia, Ennuste, Näkymä, Teema.
- Kun nimet eivät mahdu, käytetään samaa Lisää-valikkoa kuin puhelimessa. Siinä nimet ovat jo valmiina. Pelkkiä kuvakkeita ei jää.
- Hälytyksen merkki näkyy edelleen myös valikon kuvakkeessa.

### 6. Latauskerrat puhelimessa

Taulukon tilalla on luettelo, joka mahtuu ruudulle ilman sivuttaista vieritystä:

```
29.12. klo 11.15            1,44 €
Oma auto · 40 → 80 %     16,00 kWh
Säästö +0,80 €     Aurinkoa 20 %
```

- Napautus avaa latauskerran tiedot kuten nyt.
- Tila näkyy vain, kun lataus on käynnissä tai keskeytyi.
- Ajanjakso valitaan pudotusvalikosta. Tietokoneella painikkeet ja taulukko säilyvät.
- Pylväskaavion päivät ja kuukaudet näkyvät taulukon 1 muodossa.

### 7. Yhtenäiset yksityiskohdat

- Kaikki avattavat osiot näyttävät samalta: sama nuoli samassa paikassa.
- Teksti- ja valintakentät ovat yhtä korkeita.
- Kaavion selitteessä on vain se, mitä kaaviossa näkyy.
- Käyttöönoton sisennysvirhe korjataan.

## Jätetään toiseen julkaisuun

Etusivun järjestys, hintakaavion tietolaatikko, Ajastuksen ja lukituksen paikka, tyhjä yhteenveto ennen ensimmäistä latausta, odotuksen syy lukuina ("Aurinkosähköä on yli 4,0 kW, lataus tarvitsee 4,1 kW") ja uusi kuva ohjeisiin. Käyttäjä näkee etusivusta luonnokset ennen kuin sitä tehdään.

## Miten varmistetaan

- Yhteisen muotoilun testit taulukon 1 riveistä molemmilla kielillä sekä nollasta, negatiivisesta ja puuttuvasta arvosta.
- Testi, joka estää uusia kohtia ohittamasta yhteistä muotoilua ja poistuneita nimiä palaamasta. Asetushaun hakusanat ovat poikkeus.
- Testi, että jokaiselle ohjauksen syykoodille on teksti molemmilla kielillä.
- Tapahtumien testit vanhoilla ja uusilla tallennetuilla tapahtumilla.
- Kaikki näkymät katsotaan oikeassa selaimessa suomeksi ja englanniksi, vaaleana ja tummana, puhelimen, tabletin ja tietokoneen koossa. Mikään ei saa mennä päällekkäin tai leikkautua.
- Kaikki nykyiset testit ja Home Assistant -kokeet.

## Toteuttajan päätettävissä

Yhteisen muotoilun rakenne, leveys, jossa yläpalkki vaihtuu valikoksi, asetusten nimiluettelon toteutus ja muut sanamuodot, kunhan yllä olevat nimet pitävät.
