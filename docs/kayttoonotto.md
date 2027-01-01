# Lataamon käyttöönotto

Kun avaat Lataamon ensimmäistä kertaa, näet ohjatun käyttöönoton. Voit tutustua sovellukseen valitsemalla **Avaa demo**. Demo käyttää simuloitua laturia. Palaa myöhemmin kohtaan **Asetukset → Ohjattu käyttöönotto**.

<p>
  <img src="kayttoonotto.png" width="270" alt="Ohjatun käyttöönoton ensimmäinen vaihe erillisessä asennuksessa">
  <img src="asetukset.png" width="270" alt="Asetusten haku ja osiot demotilassa">
</p>

## Viisi perusvaihetta

1. **Tervetuloa**. Valitse kieli ja latauspaikan aikavyöhyke. Suomessa se on `Europe/Helsinki`. Jos käytät Home Assistantin laturia tai antureita, tarkista yhteys. Erillisessä Docker-asennuksessa syötä Home Assistantin osoite ja käyttöoikeustunnus.
2. **Laturi**. Valitse yhteystapa alla olevasta taulukosta. Tarkista virran ala- ja yläraja sekä vaiheiden määrä omasta asennuksestasi. Kun vaihdat demosta tai seurannasta oikean laturin ohjaukseen, Lataamo valitsee **Pois**-tilan ja voi keskeyttää käynnissä olevan latauksen.
3. **Hinta**. Valitse pörssisähkö, kiinteä hinta, [kiinteä hinta kulutusvaikutuksella](#kiinteä-hinta-ja-kulutusvaikutus) tai Home Assistantin hinta-anturi. Suomen Nord Pool -hinta-alue on **FI**. Avaa **Siirto ja sähkövero** ja tarkista hinnat omalta laskultasi.
4. **Auto**. Anna autolle nimi, akun käytettävissä oleva kapasiteetti ja latausraja. Jos valitset auton varaustason anturin, voit suunnitella latauksen prosentteina. Ilman varaustietoa käytä kilowattitunteja.
5. **Yhteenveto**. Tarkista ensin varoitukset. **Muokkaa** vie suoraan haluamaasi vaiheeseen. Valitse lopuksi **Avaa kojelauta**.

**Tallenna ja jatka** ottaa vaiheen käyttöön heti. Takaisin ja Ohita hylkäävät nykyisen vaiheen tallentamattomat muutokset. Kun päivität sivun samassa välilehdessä, pääset takaisin nykyiseen vaiheeseen tallennetuilla arvoilla.

## Mikä yhteystapa sopii laturilleni?

| Tilanne | Valinta |
| --- | --- |
| Laturiin voi määrittää oman OCPP-palvelimen ja laturi tukee latausprofiileja | **Sisäänrakennettu OCPP**. Syötä laturiin Lataamon näyttämä osoite. Tarkista, lisääkö laturi itse tunnuksen osoitteen loppuun. |
| Laturia voi ohjata Home Assistantissa kytkimellä tai valikolla ja virtarajaa voi säätää ampeereina | **Home Assistant -entiteetit**. Tarkista, kumpi kytkimen asento sallii latauksen. [V2C Trydan ja go-eCharger](latauslukitus.md#v2c-trydan-ja-go-echarger) |
| Toinen järjestelmä ohjaa latausta tai saat laturilta vain mittaustietoja | **Vain seuranta**. Valitse Home Assistantista laturin tila-, teho- tai energia-anturi. |
| Haluat kokeilla ilman laturia | **Demo**. |

Jos haluat hyödyntää aurinkoylijäämää, valitse alussa **Lisää verkkomittari ja aurinkosähkö**. Tarkista, että mittari näyttää verkosta otetun ja verkkoon syötetyn tehon oikein. Voit lisätä nämä tiedot myöhemmin yhteenvedosta tai asetuksista. Lataamo ei suojaa talon pääsulakkeita. Pidä asennuksen oma kuormanhallinta käytössä.

## Ensimmäinen lataus ja myöhemmät muutokset

Varmista, että latausta ohjaa vain yksi järjestelmä. Kytke auto, tarkista kaapelin tila ja valitse oma autosi. Kokeile **Heti** ja sitten **Pois**. Varmista laturista, että lataus käynnistyy ja pysähtyy. Jos haluat hyväksyä jokaisen kytkennän erikseen, [ota latauslukitus käyttöön](latauslukitus.md).

Avaa **Asetukset** ja hae esimerkiksi sanalla *siirto*, *OCPP* tai *MQTT*. Voit vaihtaa osiota yläreunan valikosta. **Tallenna** ottaa kaikkien osioiden muutokset käyttöön. **Kumoa** palauttaa tallennetut arvot. Jos jokin tieto puuttuu, tallennuspalkin **Muokkaa**-linkki vie oikeaan osioon.

## Tavallinen lataus ja poikkeava lähtö

Valitse **Älykäs** ja avaa **Aseta tavoite**. Valitse esimerkiksi **80 %** ja lähtöaika. Jos auton varaustietoa ei ole, Lataamo ehdottaa uuteen suunnitelmaan energiamäärää kilowattitunteina. Tarkista latausaika, valmistumisarvio ja hinta. Kohdassa **Lisävalinnat** voit vertailla ajoituksia, valita pelivaran tai säätää esilämmitystä. **Tallenna ja ota käyttöön** kytkee älylatauksen päälle. **Tallenna luonnos** poistaa kertalähdön käytöstä.

Jos lähdet arkisin klo 7, avaa **Asetukset → Latausrutiinit**, lisää toistuva suunnitelma ja valitse **Arkipäivät**. Valitse auto, aika ja tavoite. Tallenna ja käytä **Älykäs**-tilaa. Kun haluat poiketa viikkoajasta, toimi näin.

1. Paina kojelaudalla **Muuta seuraavaa lähtöä**. Tarkista auto ja päivä.
2. Valitse esimerkiksi **90 %** ja klo **8.15**. Paina **Muuta vain tämä lähtö**. Aiempi viikkoaika jää kyseiseltä autolta väliin samana päivänä.
3. Voit perua muutoksen kohdasta **Palauta viikkoaika**. Seuraavana päivänä tavallinen rutiini jatkuu automaattisesti.

Muut rutiinit ja erilliset kertalähdöt pysyvät voimassa. Aikaisin soveltuva lähtö on etusijalla. Käytä erillistä kertalähtöä lisämatkaan toisena päivänä. Vierasautolle valitaan edelleen tunnit.

**Älykäs** ja **Aurinko** ovat vierekkäin kojelaudalla ja Home Assistantin kortissa. Voit vaihtaa niiden välillä yhdellä painalluksella. **Ajastus** löytyy suoraan valintarivin alta. Avaa **Latauksen lisätiedot** tarkistaaksesi esimerkiksi virrat ja latausrajan. Asetusten haku sanalla *maksimivirta* vie suoraan joko laturin tai auton virtarajaan. Auton **Automaattinen optimointi** yhdistää maksimivirran ja hyötysuhteen oppimisen sekä lataustehoennusteen. Voit valita toiminnot myös yksitellen kohdasta **Optimoinnin asetukset**. Lataustehon tilapäinen korjaus toimii valinnoista riippumatta.

## Lataamo-kortin kieli Home Assistantissa

Päivitetty integraatio näyttää kortissa seuraavan tavoitteen, lähdön ja mahdolliset varoitukset. Viikkorutiinin aikana **Säädöt**-kohdan kertalähtö koskee erillistä suunnitelmaa. Muuta viikkoaikaa tai yksittäistä rutiinin lähtöä Lataamossa.

Kortti seuraa oletuksena Lataamon asetuksiin tallennettua kieltä. Jos haluat kortin aina suomeksi, avaa kortin muokkaus ja valitse **Kortin kieli → Suomi** (englanniksi **Card language → Suomi**). Valinta koskee vain tätä korttia. YAML-määrityksessä sama valinta on `language: fi`.

Valitse **Home Assistantin kieli**, jos haluat kortin seuraavan kunkin käyttäjän omaa Home Assistant -kieltä. Kortti käyttää tätä myös silloin, kun Lataamon kielitieto puuttuu esimerkiksi vanhemman sovellusversion tai MQTT:n vuoksi.

## Kuormanhallinnan seuranta ilman Wallboxin pilvipalvelua

Lataamo lukee laturin tilan suoraan paikallisesta OCPP-yhteydestä. Home Assistantin Wallbox-integraatiota ei tarvita. Jos laturi keskeyttää virransyötön (`SuspendedEVSE`), näkymässä lukee **Laturi tauolla**. Pelkkä taukotieto ei kerro keskeytyksen syytä.

Vertaa pyydettyä, tarjottua ja toteutunutta virtaa. Esimerkiksi 13 A:n pyynnön jälkeen laturi voi tarjota 8 A ja auto ottaa 8 A. Jos laturi ei ilmoita tarjottua virtaa, diagnostiikassa näkyy viiva. Lataamo näyttää Power Boostin tai Power Sharingin nimeltä vain tunnistaessaan syyn laturin OCPP-viestistä.

Kolmivaihelatauksen lisätiedot saat kohdasta **Asetukset → Kodin energia → Verkkomittari → Kuormanhallinta ja Power Boost**.

1. Valitse Home Assistantista talon päämittarin kolme eri vaihevirta-anturia L1, L2 ja L3 (A tai mA). Lukemiin pitää sisältyä auton kulutus.
2. Kopioi kuormanhallinnassa jo käytössä oleva vaihekohtainen virtaraja ja tallenna asetukset. Arvo 0 poistaa vertailun käytöstä.
3. Tarkista diagnostiikasta, että kaikki kolme lukemaa ovat tuoreita. Jos esimerkiksi L2 näyttää 23 A ja raja on 25 A, tällä vaiheella on laskennallisesti jäljellä 2 A. Kun laturi samalla odottaa virtaa, Lataamo näyttää kuormanhallinnan mahdollisena syynä.

Seuranta ei muuta laturin asetuksia tai latausvirtaa. Pidä laturin oma kuormanhallinta käytössä. Lataamo näyttää jäljellä olevan ajan nykyisellä teholla ja varoittaa, jos pitkään jatkuva rajoitus uhkaa lähtötavoitetta.

## Kun auto päivittää varaustasoa harvoin

Tarkista kohdasta **Asetukset → Autot** auton varaustasoanturi ja akun käytettävissä oleva kapasiteetti. Lataamo arvioi varaustasoa automaattisesti latauksen aikana. Se käyttää laturin energiamittaria sekä asetettua tai lataushistoriasta opittua hyötysuhdetta. Jos laturilla on vain tehomittaus, Lataamo laskee energian tuoreista teholukemista lyhyillä mittausväleillä.

Esimerkiksi 77 kWh:n akulla ja 90 %:n hyötysuhteella 2,6 kWh:n lataus nostaa arvion 17 prosentista noin 20 prosenttiin. Kun vähimmäisvaraus on 20 %, älylataus palaa silloin normaaliin suunnitelmaan. Lataus voi jatkua, jos ajankohta kuuluu suunnitelmaan tai aurinkosähköä on tarjolla.

Kojelaudalla **Arvio** tai **≈** merkitsee laskettua varaustasoa. Sen vieressä näet auton ilmoituksen ja tiedon iän Home Assistantissa. Uusi muuttunut prosenttilukema korjaa arviota myös alaspäin. Lataamo palauttaa arvion saman latauskerran aikana uudelleenkäynnistyksen jälkeen. Kaapelin irrotus päättää latauskerran.

Lataamo aloittaa arvion enintään 30 minuuttia vanhasta lukemasta ja lopettaa sen kasvattamisen tunnin kuluttua lähtölukeman aikaleimasta. Ilman luotettavaa lähtölukemaa käytössä on auton ilmoittama prosentti, jos se on saatavilla. Suunnitelman esilämmityksen aikana arvio ei kasva. Auton itsenäinen lämmitys ja muut kulutuslaitteet voivat silti nostaa arviota todellista varausta suuremmaksi.

## Kun latausteho jää suunniteltua pienemmäksi

Avaa **Asetukset → Autot → Optimoinnin asetukset** ja valitse autolle **Opi enimmäislatausvirta**. Jätä **Suunnitteluteho (kW)** arvoon **0** ja tallenna. Oppiminen on oletuksena pois päältä. Ilman opittua arvoa Lataamo laskee tehon vaiheista, jännitteestä ja auton sekä laturin virtarajoista. Kolmella vaiheella, 230 voltilla ja 13 ampeerilla tulos on 8,97 kW.

Kojelaudalla **Tavoite**-rivin alla näkyy ensin oppimisen eteneminen ja sitten **Arvioitu maksimiteho**. Avaa rivi nähdäksesi mittaushistorian. Jos auto ottaa toistuvasti 11 A ja mittari näyttää 7,5 kW, Lataamo varaa aikaa 7,5 kW:n mukaan. Se voi edelleen pyytää 13 A ja havaita tehon nousun.

Lataamo käyttää havaintoja täydellä virtapyynnöllä. Se laskee vartille mediaanin kolmesta tuoreesta mittauksesta vähintään 30 sekunnin välein. Se ohittaa muun muassa tunnistetut kuormanhallinnan rajoitukset, esilämmityksen ja vähintään 90 prosentin varaustason, kun varaustaso tunnetaan. Jos laturi ilmoittaa vain tehon, Lataamo arvioi virran tehon, vaiheiden ja jännitteen perusteella.

Neljän hyväksytyn vartin jälkeen Lataamo käyttää suurinta vähintään kahdessa vartissa saavutettua tasoa. Mukaan otetaan enintään 24 viimeisintä hyväksyttyä varttia 28 päivän ajalta samalle autolle, laturille, vaihemäärälle ja enimmäisvirran asetukselle. Jos kuormanhallinta rajoittaa kaikkia mittauksia eikä laturi ilmoita siitä, arvio voi jäädä matalaksi.

Voit myös syöttää suunnittelutehon käsin. Esimerkiksi **5,5** ohittaa opitun arvon ajoituksessa. Mittausten keruu jatkuu, jos oppiminen on päällä. Käytä laturin mittaamaa kaikkien vaiheiden yhteistehoa ennen lataushäviöitä. Lataamo huomioi hyötysuhteen erikseen ja käyttää aina enintään virtarajojen mukaista tehoa.

Esimerkiksi 58 kWh:n akkuun tarvitaan 20 prosentista 90 prosenttiin 40,6 kWh. Kun hyötysuhde on 90 %, laturilta tarvitaan noin 45,1 kWh. Teholla 5,5 kW lataukseen kuluu noin 8 tuntia 12 minuuttia eli 33 varttia, jos lataus alkaa vartin rajalla ja jatkuu keskeytyksettä. Laturin virtaraja voi edelleen olla 13 A.

### Kun lähtöaika lähestyy ja lataus hidastuu

Älylataus seuraa tallennetun auton toteutunutta tehoa automaattisesti myös silloin, kun enimmäisvirran oppiminen on pois päältä. Jos esimerkiksi pesukoneen käydessä laturi antaa pyydetyn 13 A:n sijaan 8 A, Lataamo voi aikaistaa latausta, ottaa mukaan kalliimpia vartteja tai nostaa virtapyyntöä asetettuihin rajoihin asti. Kuormanhallinta voi edelleen rajoittaa tehoa.

Lataamo tarkastelee viimeisten 15 minuutin tuoreita tehomittauksia täydellä virtapyynnöllä. Tehon pitää jäädä vähintään 10 % suunnittelutehoa pienemmäksi vähintään viiden minuutin ajan ja myös aikapainotettuna keskiarvona. Tauot ja Lataamon omat pienemmät virtapyynnöt jäävät laskennan ulkopuolelle.

Kun tällä tahdilla jäisi enintään 30 minuuttia ylimääräistä aikaa ennen suunniteltua valmistumista, Lataamo käyttää keskiarvoa tilapäisesti prosentti- tai kWh-tavoitteen ajoituksessa. Näet sen **Tavoite**-rivin alla. Korjaus poistuu, kun teho on ollut kaksi minuuttia vähintään 95 % normaalista suunnittelutehosta tai viimeisestä vahvistetusta hidastumisesta on kulunut 15 minuuttia. Auton asetukset säilyvät ennallaan.

## Kiinteä hinta ja kulutusvaikutus

Jos sopimuksessasi on kiinteä hinta ja kulutusvaikutus, valitse **Asetukset → Sähkösopimus → Kiinteä + kulutusvaikutus**. Syötä sopimuksen kiinteä hinta ja tarkista Nord Pool -hinta-alue. Lataamo laskee jokaiselle kilowattitunnille hinnan näin:

**kiinteä hinta + vartin pörssihinta − kalenterikuukauden keskimääräinen pörssihinta**

Siirto ja sähkövero lisätään päälle tavalliseen tapaan. Kun kiinteä hinta on 8 snt ja kuukauden keskihinta 6 snt, energia maksaa 4 snt pörssihinnan ollessa 2 snt ja 16 snt sen ollessa 14 snt. Latauksen ajoittaminen kuukauden sisällä säästää siis yhtä paljon kuin pörssisähköllä.

- Lataamo hakee kuukauden aiemmat Nord Pool -hinnat, kun otat sopimuksen käyttöön.
- Keskihinta on arvio, kunnes kuukauden kaikki hinnat on julkaistu. Puuttuville päiville Lataamo käyttää viimeisten 28 päivän hintatasoa.
- Lataamo korjaa kuluvan kuukauden kustannukset ja säästöt, kun keskihinta muuttuu. Ne ovat lopullisia, kun kuukauden viimeisen päivän hinnat ovat tiedossa. Yksittäisen latauksen hintakäyrään jäävät latauksen aikana tiedetyt hinnat.
- Kulutusvaikutus lasketaan verollisista pörssihinnoista. Lataamo ei huomioi kulutusvaikutuksen kattoa eikä laskutettavan hinnan alarajaa. Tarkista ne sopimusehdoista.

## Puuttuvien hintojen käsittely

Kun käytät Nord Poolia, kulutusvaikutusta tai Home Assistantin hinta-anturia, avaa **Asetukset → Sähkösopimus → Puuttuvien hintojen käsittely**. Valitse, miten älylataus vertaa verkkosähkön arvioituja ja vahvistettuja hintoja.

| Valinta | Milloin sitä kannattaa käyttää? |
| --- | --- |
| **Suosi tunnettuja hintoja** | Haluat käyttää vahvistetut jaksot ensin, vaikka yön ennuste näyttäisi halvemmalta. Lataamo voi käyttää myös arvioituja jaksoja, jotta lataus ehtii valmistua. |
| **Tasapainoinen** (oletus) | Haluat odottaa halvempaa jaksoa, jos arvioitu hintaetu on riittävän suuri. |
| **Suosi hintaennustetta** | Haluat verrata ennustetta suoraan tunnettuihin hintoihin ja hyväksyt, että lopullinen hinta voi nousta. |

Esimerkiksi jos vahvistettu iltahinta on 10 snt/kWh ja yön arvio on 8 snt/kWh, Tasapainoinen valitsee illan, kun epävarmuusvara on 3 snt/kWh ja muut olosuhteet ovat samat. Vara vaikuttaa vain ajankohtien vertailuun. Näytetty kustannusarvio käyttää yön hintana 8 snt/kWh.

Ennuste käyttää enintään 28 päivän hintahistoriaa, paikallista kellonaikaa, viikonpäivää ja viime päivien hintatasoa. Lataamo lisää arvioituun pörssihintaan kyseisen vartin siirtomaksun, veron ja marginaalin tai kulutusvaikutuksen ehdot. Jos historiaa ei vielä ole tarpeeksi, Lataamo hyödyntää yöhinnan vara-arvoa ja saatavilla olevia hintoja.

Kaavion viivoitetut pylväät ovat arvioita. Katkoviiva erottaa ne vahvistetuista jaksoista. Alustava suunnitelma kertoo verkkolatauksen määrän kummassakin ryhmässä ja päivittyy hintojen vahvistuessa. **Aurinko**-tila käyttää edelleen mitattua ylijäämää. Aurinkoa suosivassa lähtösuunnitelmassa aurinko on etusijalla. Heti ja mahdollisimman myöhään ajoitetut suunnitelmat noudattavat edelleen valittua ajoitusta.

## Vaalea ja tumma teema

Valitse yläpalkin teemavalikosta **Automaattinen**. Puhelimessa valinta löytyy kohdasta **Lisää → Teema**. Lataamo seuraa Home Assistantin vaaleaa tai tummaa tilaa heti. Erillisessä asennuksessa tai jos upotus ei välitä väritilaa, Lataamo seuraa selaimen asetusta.

Voit myös valita tähän selaimeen **Vaalea** tai **Tumma**. Ylläpitäjä voi asettaa yhteisen oletuksen kohdassa **Asetukset → Ulkoasu → Oletusteema**. Valitse teemavalikosta oletukseksi merkitty vaihtoehto, kun haluat palata yhteiseen asetukseen.

## Kojelaudan muokkaaminen

Avaa yläpalkista **Kojelaudan näkymä** tai puhelimessa **Lisää → Kojelaudan näkymä**. Valinnat tallentuvat tähän selaimeen, jos selain sallii tallennuksen.

- **Tavallinen** näyttää laturin ohjaimet ja latausrajan suoraan.
- **Tiivis** jättää enemmän tilaa kaaviolle. Napauta **Latausraja**-riviä, kun haluat säätää rajaa.
- **Seinänäyttö** suurentaa lataustehon, varaustason ja ladatun energian. Voit vaihtaa lataustilaa ja hyväksyä latausluvan. Käytä yhteisellä tabletilla sopivilla käyttöoikeuksilla varustettua Home Assistant -tiliä. Näkymävalinta ei rajoita käyttöoikeuksia.

Tavallisessa ja tiiviissä näkymässä voit piilottaa pikatoiminnot, latauskerran mittarit, säästöt ja kaavion erikseen. Hälytykset ja aktiivisen tauon peruutus pysyvät käytettävissä. Kun Home Assistant välittää korostusvärin, voit ottaa sen käyttöön tai pois samasta valikosta. **Palauta oletukset** palauttaa tämän selaimen näkymävalinnat. Latausasetukset säilyvät ennallaan.

## Jos Lataamo sammuu muutaman minuutin kuluttua käynnistyksestä

Jos Home Assistantin sovelluslokissa näkyy osoitteesta `172.30.32.2` toistuvasti `GET /api/health` ja `403 Forbidden`, päivitä **Lataamo EV Charger** -sovellus versioon 0.25.1 tai uudempaan. Pelkkä HACS-integraation päivitys ei korjaa sovellusta.

Tarkista sovelluksen tietosivulta, että automaattinen käynnistys ja **Watchdog** ovat päällä. Käynnistä sovellus tarvittaessa. Tarkista noin viiden minuutin kuluttua, että myös osoitteesta `172.30.32.2` tulevat terveystarkistukset saavat vastauksen `200 OK`. Jos sovellus sammuu edelleen, tarkista Supervisorin loki samalta ajalta.
