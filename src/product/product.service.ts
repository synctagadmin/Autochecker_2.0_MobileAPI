import { BadRequestException, forwardRef, HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { adminRestock, AdminRestockUnavailable } from './admin-restock.client';
import { ebayRequestProblem, readRestockRequest, REQUEST_ID } from './restock-request';
import { InjectModel } from '@nestjs/mongoose';
import { Console } from 'console';
import { Model } from 'mongoose';

import * as mongoose from 'mongoose';
import { AUTO_ERRORMSG, SPARK_NOTIFY, stockHistoryMsg, colorCode, mobileStockChangeMessage } from 'src/util/constant';
import { BASE64String, encryptDataAccount, getDate, getSuccess, randomString, sleep } from '../util/utils';

import { decryptData, encryptData } from '../util/utils';
import { hasScrapeTitle, savedScrapeHasTitle, SAVED_SCRAPE_LOOKBACK } from './scrape-title';
import { isPartId } from './part-id';
import { addSourceProblem, readSourceId } from './add-source';
import { autoRelistedOf, statusLabel } from './status-label';
import { readStatusFilter, statusQuery } from './status-filter';
import { exactPartNumberPattern, isExactPartNumber, normalizePartNumber, partNumberCondition } from './part-number-search';
import { compareNewestFirst, listSort, readDateOrder } from './list-order';
import { EBAY_UPDATES_OFF_MESSAGE, mobileEbayUpdatesEnabled } from './ebay-switch';
import { toStringArray, toNameList, toObjectArray, measurementFields, validatePartFields, deriveFieldChanges, mergeActivityChanges, numberOrZero, quantityActivity, AVAILABLE_QUANTITY_ACTIVITY, EBAY_QUANTITY_ACTIVITY } from '../util/partFields';

import { SettingService } from 'src/setting/setting.service';
import { UsersService } from 'src/users/users.service';

export type User = any;

/**
 * Statuses whose listing can hold an order not yet invoiced: listed, revised, relisted (2-4)
 * and ended / sold (5, 6). A listing that sold out on an order still holds it until the invoice
 * is made (SIVA1, order 15-15569-72197, 2026-12-22). AdminAPI's mobile-restock check asks
 * about orders for the same statuses.
 */
const ORDER_LISTING_STATUSES = [2, 3, 4, 5, 6];

@Injectable()
export class productService {

    constructor(
        @InjectModel('ProductDetail') private readonly ProductDetails: Model<any>,
        @InjectModel('ProductActivityLog') private readonly ProductActivityLog: Model<any>,
        @InjectModel('ProductScrapDetail') private readonly ProductScrapDetail: Model<any>,
        @InjectModel('uuids') private readonly uuids: Model<any>,
        @InjectModel('FilteredStock') public filteredStockModel: Model<any>,
        @InjectModel('NonFilteredStock') public NonFilterStockModel: Model<any>,
        @InjectModel('SuperSeededPartDetails') private readonly superSeededPartDetails: Model<any>,
        @InjectModel('StockHistory') public stockHistoryModel: Model<any>,
        @InjectModel('SerialNumberLogs') public serialNumberLogsModel: Model<any>,
        @InjectModel('UserDetails') private readonly userDetailsModel: Model<any>,
        @InjectModel('Setting') private readonly settingModel: Model<any>,
        @InjectModel('MobileRestockRequest') private readonly restockRequests: Model<any>,


        public readonly usersService: UsersService,
    ) { }

    async UpdatePost() {
        this.ProductDetails.updateMany({ color: { $eq: null } }, {
            color: {
                "Id": "2",
                "colorCode": "#FFFFFF",
                "name": "White"
            }
        }).exec();


    }


    async createProductDetails(userInfo: any, userId: string) {

        // Shape only, before anything is written. Values are deliberately NOT checked
        // against the OtherInfo lists: Texture and Finish both carry an "Other" option
        // whose purpose is to let the user type something that is not in the list.
        validatePartFields(userInfo);

        var new1 = await this.usersService.ValidateUser(userId);

        console.log("Hi", userInfo.placement.replace(/\s?$/, ''), userInfo.partNumber)

        var list;
        let partTrim = ''; let make = '';

        const userDetil = await this.usersService.logInAuth(userId);
        if (userDetil) {
            if (userInfo.partMake == 'INFINITI' || userInfo.partMake == 'GMC' || userInfo.partMake == 'BMW' || userInfo.partMake == "ASTON MARTIN" || userInfo.partMake == "McLaren" || userInfo.partMake == "FIAT")
                make = userInfo.partMake
            else
                make = userInfo.partMake.toLowerCase().replace(/\b[a-z]/g, function (letter) { return letter.toUpperCase(); });

            console.log("make", make)

            const country = userInfo.partCountry == 'NA' ? 'NA' : userInfo.partCountry.toLowerCase().replace(/\b[a-z]/g, function (letter) { return letter.toUpperCase(); });

            console.log('partNumber', userInfo.partNumber)

            if (make == 'Dodge' || make == 'Mitsubishi') {
                if (userInfo.partNumber.length > 11) {
                    let data = userInfo.partNumber.replace(/-001|1-|-|\s/g, "").trim()
                    console.log('partNumber2', data)
                    partTrim = data
                    // this.ProductDetails.updateOne({ _id: mongoose.Types.ObjectId(value._id) }, {
                    //   partNumberTrim:  data
                    // }).exec();
                    // let data = userInfo.partNumber.replace(/-|_|\s/g, "|").trim();
                    // console.log('data', data);
                    // let newdata = data.split('|');
                    // if (newdata.length <= 2) {
                    //     for (var i = 0; i < newdata.length; i++) {
                    //         if (newdata[i].length >= 10) {
                    //             console.log('value', newdata[i], data, userInfo.partNumber)
                    //             partTrim = newdata[i];
                    //         }
                    //         else {
                    //             partTrim = userInfo.partNumber.replace(/-|_|\s/g, "").trim();
                    //         }
                    //     }
                    // }
                    // else {
                    //     partTrim = userInfo.partNumber.replace(/-|_|\s/g, "").trim();
                    // }
                }
                else {
                    console.log('partNumber', userInfo.partNumber.replace(/-001|1-|-|\s/g, "").trim())
                    partTrim = userInfo.partNumber.replace(/-|_|\s/g, "").trim();
                }
            }
            else {
                console.log('partNumber', userInfo.partNumber.replace(/-|_|\s/g, "").trim())
                partTrim = userInfo.partNumber.replace(/-|_|\s/g, "").trim();
            }

            let postclapLists = await this.ProductDetails.find({ partNumberTrim: partTrim, partMake: make }).sort({ modifiedDate: 'desc' }).exec();
            //console.log('hi', postclapLists);
            // "Add as New Inventory": the record the user picked decides, not the newest
            // record with this part number (add-source.ts, 2026-12-24). No id sent = old rule.
            const source = readSourceId(userInfo);
            const picked = source.id
                ? await this.ProductDetails.findOne({ _id: source.id }).select({ status: 1, partNumberTrim: 1 }).lean().exec()
                : null;
            const sourceProblem = addSourceProblem({ asked: source.asked, picked, newest: postclapLists?.[0], partTrim });
            if (sourceProblem === 'junk')
                throw await new HttpException(AUTO_ERRORMSG.POST_JUNK_EXIST, HttpStatus.BAD_REQUEST);
            if (sourceProblem === 'not-found')
                throw await new HttpException(AUTO_ERRORMSG.POST_NOT_EXIST, HttpStatus.NOT_FOUND);
            if (sourceProblem === 'mismatch')
                throw await new HttpException(AUTO_ERRORMSG.ADD_SOURCE_MISMATCH, HttpStatus.BAD_REQUEST);
            let uuidRecord;
            if (userInfo.serialNumber && userInfo.serialNumber != 'NA') {
                if (!userInfo.allowDuplicate) {
                    let alreadyExists = await this.ProductDetails.find({ serialNumber: userInfo.serialNumber }).sort({ modifiedDate: 'desc' }).count();
                    if (alreadyExists && alreadyExists > 0) {
                        throw await new HttpException(AUTO_ERRORMSG.SERIAL_NUMBER_EXIST, HttpStatus.BAD_REQUEST);
                    } else {
                        uuidRecord = await this.uuids.findOne({ type: userInfo.serialNumber });
                        if (uuidRecord == null) {
                            throw await new HttpException(AUTO_ERRORMSG.UUID_DOES_NOT_MATCH_FOR_SERIAL_NUMBER, HttpStatus.BAD_REQUEST);
                        }
                    }
                } else {
                    uuidRecord = await this.uuids.findOne({ type: userInfo.serialNumber });
                    if (uuidRecord == null) {
                        throw await new HttpException(AUTO_ERRORMSG.UUID_DOES_NOT_MATCH_FOR_SERIAL_NUMBER, HttpStatus.BAD_REQUEST);
                    }
                }

            }

            let color = postclapLists && postclapLists.length > 0 ? this.getColor(postclapLists) : 'Red';
            // if (userInfo.condition == "New, flawed" && !userInfo.notes.includes('New OEM less the box never installed')) {
            //     userInfo.notes = userInfo.notes + ', ' + 'New OEM less the box never installed'
            // }
            let findScrapExists = await this.ProductDetails.find({ partNumberTrim: partTrim, partMake: make, isLoadStatus: 1 }).count();

            var user = await this.ProductDetails.create({
                userId: userId,
                userName: userDetil.displayName,
                status: 0,
                partNumber: userInfo.partNumber,
                partNumberTrim: partTrim,
                partNumberBase: partTrim,
                interChangePartNumber: 'NA',
                partTitle: userInfo.partTitle,
                partQuantity: userInfo.partQuantity,
                partMake: make,
                partCountry: country,
                partImages: userInfo.partImages,
                baseImageURL: userInfo.baseImageURL,
                location: userInfo.location,
                boxNumber: userInfo.boxNumber,
                // Multi-select now. toObjectArray also removes a crash that was already
                // here: Object.keys(undefined) throws, so a request omitting `color`
                // failed with a 500 rather than saving without one.
                color: toObjectArray(userInfo.color),
                placement: userInfo.placement.replace(/\s?$/, ''),
                condition: userInfo.condition,
                conditionId: userInfo.conditionId,
                notes: userInfo.notes,
                texture: toStringArray(userInfo.texture),
                finish: toStringArray(userInfo.finish),
                ...measurementFields(userInfo),
                isProductStatus: 0,
                isLoadStatus: findScrapExists == 0 ? 0 : -2,
                relistFlag: color ? color : 'Red',
                adminId: userDetil.adminId,
                createdDate: getDate(),
                modifiedDate: getDate(),
                priceValue: 0,
                isSelectedCheckBox: false,
                serialNumber: userInfo.serialNumber ? userInfo.serialNumber : 'NA',
                uuid: userInfo.serialNumber && uuidRecord ? uuidRecord.uuid : 'NA',
                totalQuantity: userInfo.partQuantity,
                availableQuantity: userInfo.partQuantity,
                ebayQuantity: 0,
                ecomQuantity: 0,
                addedToStock: false,
                clonedItem: false
            });

            if (userInfo.serialNumber && userInfo.serialNumber != 'NA') {
                let createLog = await this.serialNumberLogsModel.create({
                    createdDate: getDate(),
                    modifiedDate: getDate(),
                    partNumber: userInfo.partNumber,
                    serialNumber: userInfo.serialNumber,
                    type: 1,
                    description: 'Serial number attached to a part number'
                })
            }


            list = {
                status: 1,
                message: "Saved Sucessfully"
            }
        }
        else {
            throw new BadRequestException(AUTO_ERRORMSG.USER_NOT_MATCH)
        }
        return getSuccess(list);
    }


    async updateHistory(userInfo, from?) {
        console.log(userInfo, "userInfo");
        let updateObject = {
            addedToStock: true
        }
        if (from == 'nonFilter') {
            updateObject['partQuantity'] = userInfo.newQuantity;
            updateObject['totalQuantity'] = userInfo.newQuantity;
            updateObject['availableQuantity'] = userInfo.newQuantity;
        }
        let addedToStock = await this.ProductDetails.updateOne({ _id: mongoose.Types.ObjectId(userInfo.id) },
            {
                $set: updateObject
            }).exec();
        //console.log(userInfo, 'userInfo');
        let trackHistory = await this.stockHistoryModel.create({
            partNumberSubId: userInfo.revertId ? userInfo.revertId : userInfo.id,
            partNumber: userInfo.partNumber,
            createdDate: getDate(),
            modifiedDate: getDate(),
            quantityChange: userInfo.quantityDiff,
            currentQuantity: userInfo.newQuantity,
            oldQuantity: userInfo.oldQuantity,
            description: userInfo.description,
            nonFilterRows: userInfo.nonFilterRows ? userInfo.nonFilterRows : {}
        });
        if (trackHistory) {
            return true;
        }
        // console.log(trackHistory, "trackHistory");
    }

    getColor(postclapLists) {
        let colorArray = [];
        let finalColorArray = [];
        let status = postclapLists.map((x: any) => x.status);
        if (status) {
            let colorStatusArray = [
                { "color": "Red", "status": [-1, 0, 1] },
                { "color": "Yellow", "status": [2, 3] },
                { "color": "Blue", "status": [4, 5] },
                { "color": "Green", "status": [6] }
            ];

            colorStatusArray.forEach(element => {
                let statusValue = element.status.filter(x => status.includes(x));
                statusValue = [...new Set(statusValue)];
                if (statusValue.length > 0) {
                    colorArray.push(element.color);
                }
            });
            if (colorArray && colorArray.length >= 2 && colorArray.includes('Red')) {
                finalColorArray = colorArray.filter(x => x != 'Red');
            } else {
                finalColorArray = colorArray;
            }
        }
        return status && finalColorArray.length > 0 ? (finalColorArray.length > 1 ? 'Orange' : finalColorArray[0]) : 'Red';

    }

    async delete() {

    }
    async postRequest(status?) {
        // this.ProductDetails.updateMany({ isLoadStatus: 1 }, {
        //     isLoadStatus: 0}).exec();

        // const postclapLists = await this.ProductDetails.find({ partNumberTrim: '81400C5000QQK', isLoadStatus: { $nin: [1, -1] }, partMake: { $in: ['Mitsubishi', 'Audi', 'Buick', 'Cadillac', 'Chevrolet', 'Chrysler', 'GMC', 'Jeep', 'Dodge', 'Mazda', 'Oldsmobile', 'Pontiac', 'Ram', 'Saturn', 'BMW', 'Hyundai', 'Kia'] } }).select({ "partNumberTrim": 1, "partMake": 1, "isLoadStatus": 1 })
        //     .sort({ modifiedDate: 'desc' }).limit(6).exec();
        // Get the current date
        var matchObject;

        if (status && status == 'minusOne') {
            ////const today = new Date();

            // Subtract 1 day to get yesterday's date
            ////const yesterday = new Date(today);
            ////yesterday.setDate(today.getDate() - 1);

            // Set the time to the start of the day (midnight)
            ////yesterday.setHours(0, 0, 0, 0);

            // Convert the start of the day to epoch format
            ////const startOfDayEpoch = yesterday.getTime() / 1000; // divide by 1000 to convert milliseconds to seconds

            // Set the time to just before midnight
            ////yesterday.setHours(23, 59, 59, 999);

            // Convert just before midnight to epoch format
            ////const endOfDayEpoch = yesterday.getTime() / 1000;

            //// console.log(startOfDayEpoch, "startOfDayEpoch");
            //// console.log(endOfDayEpoch, "endOfDayEpoch");
            matchObject = {
                "isLoadStatus": { $in: [-1] }, partMake: {
                    $nin: ['ASTON MARTIN', 'Bentley', 'Bosch', 'Ferrari'
                        , 'Lamborghini', 'Maserati', 'McLaren', 'Rolls-Royce', 'Exotics','Other',
                    "Harley Davidson", "Kenworth", "Peterbuilt", "International", "Freightliner", "Komatsu", "John Deere", "Yale",
                    "Paccar"
                    ]
                }, status: { $in: [0, 1] },
                // $and: [{ "loadedDate": {$gte: startOfDayEpoch }}, {"loadedDate": {$lte: endOfDayEpoch}
                // partNumberTrim :{$in: [
                //     'MR587341','AY2727001291','74232AE021', '7801B003A',  '8330A059', 
                //     '8619053050', 'MB527551',  '8946550130', '4162A036',  '0261230101',  '8541G828',  '8108A010',
                //     'MR437265',  '8966633442',  '2430A262', '0280160587', '8301B115', '8966153564', 'J5T25094',
                //    '569001U500VA'
                //  ]}
                //partNumber :{$in: ['MR171364']}

            }
            console.log(matchObject, "match object in line 284");
        } else {
            console.log(matchObject, "match object in line 286");
            matchObject = {
                "isLoadStatus": { "$in": [0, -1] }, partMake: {
                    $nin: ['ASTON MARTIN', 'Bentley', 'Bosch', 'Ferrari'
                        , 'Lamborghini', 'Maserati', 'McLaren', 'Rolls-Royce', 'Exotics','Other',
                    "Harley Davidson", "Kenworth", "Peterbuilt", "International", "Freightliner", "Komatsu", "John Deere", "Yale",
                    "Paccar"
                    ]
                }, status: { $in: [0, 1] }
            }
        }
        let postclapLists = await this.ProductDetails.aggregate([
            {
                "$match": matchObject
            }, {
                $group: {
                    _id: "$partNumberTrim",
                    Brand: { "$first": "$partMake" }
                }
            },
            { $sort: { modifiedDate: -1 } },
            { "$project": { "partNumberTrim": "$_id", "partMake": "$Brand", "_id": 0 } },
            {
                $limit: 1
            }
        ]).exec();
        return postclapLists
    };

    async postRequestFindByPart(brand: string, partNumber: string) {
        const colorSkippedPart = partNumber.substring(0, partNumber.length - 2);

        const partNumberCond = {
            $or: [
            { partNumber: partNumber },
            { partNumber: new RegExp(`^${colorSkippedPart}[A-Za-z]{2}$`, "i") }
            ]
        };

        // Count only saved scrapes WITH A TITLE. Every caller treats a non-zero answer as
        // "already scraped" and turns the part green, so an untitled scrape saved before
        // that rule must not count. See scrape-title.ts.
        const savedScrapes = await this.ProductScrapDetail.find({
            ...partNumberCond,
            brand: brand
        }).select({ OtherData: 1 }).sort({ createdDate: -1 }).limit(SAVED_SCRAPE_LOOKBACK).exec();
        const postclapLists = savedScrapes.filter((row) => savedScrapeHasTitle(row?.OtherData)).length;

        return postclapLists;
    };


    async superSeededPartDetailsList(partNumber: string) {
        let postclapLists = await this.superSeededPartDetails.findOne({
            $or: [{ "SuperSeedList": { $regex: partNumber.replace(/-|_|\s/g, "").trim(), $options: 'i' } }, { "BasePart": { $regex: partNumber.replace(/-|_|\s/g, "").trim(), $options: 'i' } }]
        }).sort({ createdDate: 'desc' }).exec();
        return postclapLists
    };

    async saveScrap(data: any, brand: string, partNumber: string, status?) {

        let encrypt = encryptDataAccount(data);
        console.log('data.length: ', encrypt.length, brand, partNumber);

        let scrapExist2 = await this.postRequestFindByPart(brand, partNumber);
        console.log('scrapExist2', scrapExist2);
        if (scrapExist2 == 0) {

            //let finaldata = JSON.parse(data);
            console.log('finaldata', data && data.ListingDetails && data.ListingDetails.PartNumber ? data.ListingDetails.PartNumber : 'No Partnumber found');

            if (encrypt.length > 576) {
                // No title, no green: an untitled reply is treated like an empty one.
                // See scrape-title.ts.
                if (data?.ListingDetails?.PartNumber != 'NA' && hasScrapeTitle(data)) {
                    var user = await this.ProductScrapDetail.create({
                        status: 1,
                        brand: brand,
                        OtherData: encrypt,
                        partNumber: partNumber.replace(/-|_|\s/g, "").trim(),
                        createdDate: getDate(),
                        modifiedDate: getDate()
                    });
                    await this.ProductDetails.updateMany({
                        partNumberTrim: partNumber,
                        partMake: brand
                    }, {
                        isLoadStatus: 1,
                        modifiedDate: getDate(),
                        loadedDate: getDate(),
                        partNumberBase: partNumber
                    });

                    await sleep(1000);
                }
                else {
                    await this.ProductDetails.updateMany({
                        partNumberTrim: partNumber,
                        partMake: brand
                    }, {
                        isLoadStatus: status && status == 'minusOne' ? -2 : -1,
                        modifiedDate: getDate(),
                        loadedDate: getDate(),
                        partNumberBase: partNumber
                    });
                }
            }
            else {
                console.log('data: ', data, brand, partNumber);
                await this.ProductDetails.updateMany({
                    partNumberTrim: partNumber,
                    partMake: brand
                }, {
                    isLoadStatus: status && status == 'minusOne' ? -2 : -1,
                    modifiedDate: getDate(),
                    loadedDate: getDate(),
                    partNumberBase: partNumber
                });
            }

        }
        else {
            await this.prodScrapUpdate(brand, partNumber);
        }
    };

    async prodScrapUpdate(brand: string, partNumber: string) {
        await this.ProductDetails.updateMany({
            partNumberTrim: partNumber,
            partMake: brand
        }, {
            isLoadStatus: 1,
            modifiedDate: getDate(),
            loadedDate: getDate(),
            partNumberBase: partNumber
        });

    }
    async view(searchText: any, userId: string) {
        var new1 = await this.usersService.ValidateUser(userId);
        console.log('hi', searchText);
        if (searchText.paginator.nextPage === 0)
            throw new BadRequestException(AUTO_ERRORMSG.NEXTPAGE_NOT_EXIST);
        var clapList = [];
        var room_condition;

        if (searchText.user != '')
            room_condition = mongoose.Types.ObjectId(searchText.user);
        else
            room_condition = { '$ne': null };


        var skip = ((searchText.paginator.nextPage * searchText.paginator.pageSize) - searchText.paginator.pageSize);
        let postclapLists;
        let searchValue = searchText.partNo;
        // Only these statuses when the app sends filteredStatusCode; NA / empty / absent
        // means no filter. A bad value is a 400, before the database is asked.
        const statusFilter = readStatusFilter(searchText.filteredStatusCode);
        // Which date the list is sorted on, newest first: 1 / absent / NA = created (the
        // default), 2 = modified. A bad value is a 400, like filteredStatusCode.
        const dateField = readDateOrder(searchText.filteredDateOrder);
        // emptyLocation is skipped for now: every request runs the normal search below, whatever
        // the app sends. With emptyLocation == true this used to return only parts with
        // status >= 2, no serial number and a location other than 'NA' / ''. To bring it back,
        // uncomment this block and the closing brace after the normal search.
        // if (searchText.emptyLocation == true) {
        //     postclapLists = await this.ProductDetails.find({
        //         boxNumber: { $regex: searchText.boxNo, $options: 'i' },
        //         partMake: { $regex: searchText.brand, $options: 'i' },
        //         partTitle: { $regex: searchText.partTitle, $options: 'i' },
        //         userId: room_condition, status: { $gte: 2 },
        //         serialNumber: { $in: ['NA', '', undefined] },
        //         location: { $nin: ['NA', ''] },
        //         partNumberTrim: partNumberCondition(searchValue),
        //
        //     }).sort({ createdDate: 'desc' }).skip(skip).limit(searchText.paginator.pageSize + 1);
        // } else {
            // Part number: NARROW, from the start (part-number-search.ts): "TEST123" finds
            // TEST123, TEST12345, TEST1234567 - no longer XTEST123 (client, 2026-12-17).
            const listQuery = {
                boxNumber: { $regex: searchText.boxNo, $options: 'i' },
                partNumberTrim: partNumberCondition(searchValue),
                partMake: { $regex: searchText.brand, $options: 'i' },
                partTitle: { $regex: searchText.partTitle, $options: 'i' },
                userId: room_condition,
                ...statusQuery(statusFilter)
            };
            const exactPattern = exactPartNumberPattern(searchValue);
            if (exactPattern) {
                // A part number was typed: the exact one first (TEST123 before TEST12345),
                // then the rest, each newest first on the chosen date (client, 2026-12-17).
                // Ranked and paged in the database, so every page follows the same order;
                // the records themselves are then read as before, so the reply is unchanged.
                const ranked = await this.ProductDetails.aggregate([
                    { $match: listQuery },
                    { $addFields: { exactPartNumber: { $cond: [{ $regexMatch: { input: { $ifNull: ['$partNumberTrim', ''] }, regex: exactPattern, options: 'i' } }, 1, 0] } } },
                    { $sort: { exactPartNumber: -1, ...listSort(dateField) } },
                    { $skip: skip },
                    { $limit: searchText.paginator.pageSize + 1 },
                    { $project: { _id: 1 } },
                ]);
                const ids = ranked.map((r: any) => r._id);
                const docs = ids.length ? await this.ProductDetails.find({ _id: { $in: ids } }) : [];
                const byId = new Map(docs.map((d: any) => [String(d._id), d]));
                postclapLists = ids.map((id: any) => byId.get(String(id))).filter(Boolean);
            } else {
                postclapLists = await this.ProductDetails.find(listQuery)
                    .sort(listSort(dateField)).skip(skip).limit(searchText.paginator.pageSize + 1);
            }
        // }

        let lastPaginateKey = 0;
        let previousPaginateKey = 0;

        console.log(postclapLists, 'postclapLists')

        await Promise.all(postclapLists.map(async (value, index) => {
            //  for (var t = 0; t < postclapLists.length; t++) {
            lastPaginateKey = value.createdDate;
            let baseImageURL = value.baseImageURL;

            if ((baseImageURL.includes("white1.jpg") || baseImageURL.includes("white2.jpg"))
                && value.partImages && value.partImages.length > 0) {
                baseImageURL = value.partImages.length > 2 ? value.partImages[2].URL : value.partImages[0].URL;
            }
            if (index < searchText.paginator.pageSize) {
                clapList.push({
                    _id: value._id,
                    status: value.status,
                    partNumber: value.partNumber,
                    partTitle: value.partTitle,
                    partQuantity: value.partQuantity,
                    userName: value.userName,
                    userId: value.userId,
                    partMake: value.partMake,
                    partCountry: value.partCountry,
                    baseImageURL: baseImageURL,
                    partImages: value.partImages,
                    location: value.location,
                    boxNumber: value.boxNumber,
                    // Normalised on the way OUT as well as in, so a record written before
                    // the migration still reaches the app as an array.
                    color: toObjectArray(value.color),
                    placement: value.placement === undefined ? '' : value.placement,
                    condition: value.condition === undefined ? '' : value.condition,
                    conditionId: value.conditionId === undefined ? 0 : value.conditionId,
                    texture: toNameList(value.texture),
                    finish: toNameList(value.finish),
                    // 0, never null - every field in a row carries a value of its own type,
                    // so no client has to guard for null. Storage keeps the distinction:
                    // a key the request omits is absent in the document, not written as 0.
                    lbs: numberOrZero(value.lbs),
                    oz: numberOrZero(value.oz),
                    length: numberOrZero(value.length),
                    width: numberOrZero(value.width),
                    height: numberOrZero(value.height),
                    notes: value.notes,
                    createdDate: value.createdDate,
                    modifiedDate: value.modifiedDate,
                    serialNumber: value.serialNumber && value.serialNumber != '' ? value.serialNumber : 'NA',
                    uuid: value.uuid && value.uuid != '' ? value.uuid : 'NA',
                    availableQuantity: value.availableQuantity,
                    ebayQuantity: value.ebayQuantity,
                    totalQuantity: value.totalQuantity,
                    // The website's label and badge colours for this status (status-label.ts).
                    ...statusLabel(value.status, autoRelistedOf(value))
                });
            }
        }));

        if (postclapLists.length - 1 == searchText.paginator.pageSize) {
            lastPaginateKey = searchText.paginator.nextPage + 1;
            previousPaginateKey = searchText.paginator.nextPage - 1;
        }
        else {
            lastPaginateKey = 0;
            previousPaginateKey = searchText.paginator.nextPage - 1;
        }
        var result = {
            // The rows are pushed from parallel callbacks, so put them back in the order the
            // database returned - on the same date the app asked for.
            // Exact part number first, as the database ranked them; then newest first.
            list: clapList.sort((a: any, b: any) =>
                Number(isExactPartNumber(searchValue, b.partNumber)) - Number(isExactPartNumber(searchValue, a.partNumber))
                || compareNewestFirst(dateField)(a, b)),
            paginator: {
                pageSize: searchText.paginator.pageSize,
                pageNumber: searchText.paginator.nextPage + 1,
                totalPages: searchText.paginator.nextPage + 1,
                nextPage: lastPaginateKey,
                previousPage: previousPaginateKey,
            }
        };
        return getSuccess(result);
    }

    async removeSerialNumber(data, userId) {
        try {
            console.log(data, data._id, data.serialNumber, "data in line 7125");
            if (data && data._id && data.serialNumber) {
                let updateProductDetails: any = await this.ProductDetails.updateOne({ _id: mongoose.Types.ObjectId(data._id), serialNumber: data.serialNumber }, {
                    $set: {
                        serialNumber: '',
                        uuid: ''
                    }
                }).exec();
                console.log(updateProductDetails, "line no 511");
                if (updateProductDetails && updateProductDetails.nModified > 0) {
                    const userDetil = await this.usersService.logInAuth(userId);

                    let product = await this.ProductDetails.findOne({ _id: mongoose.Types.ObjectId(data._id) }).select({ status: 1 }).exec();
                    let createLog = await this.serialNumberLogsModel.create({
                        createdDate: getDate(),
                        modifiedDate: getDate(),
                        partNumber: data.partNumber,
                        serialNumber: data.serialNumber,
                        type: 2,
                        description: 'Serial number removed from a part number',
                        status: product.status,
                        partId: data._id,
                        userType: 'User',
                        userName: userDetil.displayName
                    })
                    let result = {
                        status: true,
                        message: "Serial Number removed successfully"
                    }
                    return getSuccess(result)
                } else {
                    throw new BadRequestException(AUTO_ERRORMSG.INVALID_REQUEST);
                }
            } else {
                console.log("line no 7149");
                throw new BadRequestException(AUTO_ERRORMSG.INVALID_REQUEST);
            }
        } catch (e) {
            console.log(e, "error in line 7141");
            throw new BadRequestException(AUTO_ERRORMSG.COMMON_ERROR_BLOCK);

        }
    }


    async serialNumberList(data) {
        let serialList = [];
        try {
            //     serialList = await this.serialNumberLogsModel.find({
            //         serialNumber: { $regex: data.serialNumber, $options: 'i' }
            //     }).select({serialNumber:1,modifiedDate:1}).collation({ locale: "en_US", numericOrdering: true }).exec();
            //    return serialList;


            const result = await this.serialNumberLogsModel.aggregate([
                // Match documents where serialNumber starts with the specified prefix
                {
                    $match: {
                        serialNumber: { $regex: data.serialNumber, $options: 'i' }
                    }
                },
                // Group by serialNumber and get the latest modifiedDate for each serialNumber
                {
                    $group: {
                        _id: '$serialNumber',
                        latestModifiedDate: { $max: '$modifiedDate' },
                    },
                },

                // Lookup to join with the 'productdetails' collection and filter out serialNumbers that exist in 'productdetails'
                {
                    $lookup: {
                        from: 'productdetails', // The collection to look up against
                        localField: '_id', // The serialNumber from serialNumberLogsModel
                        foreignField: 'serialNumber', // The field in 'productdetails' to match against
                        as: 'productDetails' // Alias for the result
                    }
                },

                // Match documents where the serialNumber is not present in 'productdetails'
                {
                    $match: {
                        'productDetails': { $size: 0 } // Ensure that there are no matching records in productdetails
                    }
                },

                // Lookup again to join back with the 'serialNumberLogs' collection to fetch the full document for the latest modifiedDate
                {
                    $lookup: {
                        from: 'serialnumberlogs', // The collection you're working with
                        let: { serialNumber: '$_id', modifiedDate: '$latestModifiedDate' },
                        pipeline: [
                            {
                                $match: {
                                    $expr: {
                                        $and: [
                                            { $eq: ['$serialNumber', '$$serialNumber'] },
                                            { $eq: ['$modifiedDate', '$$modifiedDate'] },
                                            { $eq: ['$type', 2] }, // Only get records where type is 2
                                        ],
                                    },
                                },
                            },
                        ],
                        as: 'latestLogs',
                    },
                },

                // Unwind the resulting array to flatten the results
                { $unwind: '$latestLogs' },

                // Replace the root to get only the document itself
                { $replaceRoot: { newRoot: '$latestLogs' } },

                // Sort by modifiedDate in descending order
                { $sort: { modifiedDate: -1 } }
            ]);

            return getSuccess(result);


        } catch (e) {
            console.log(e);
            throw new BadRequestException(AUTO_ERRORMSG.COMMON_ERROR_BLOCK);
        }



    }

    async serialNumberHistory(data) {
        try {
            if (data && data.serialNumber) {
                let fetchHistoryList = await this.serialNumberLogsModel.find({ serialNumber: data.serialNumber }).sort({ createdDate: -1 }).exec()
                // let result = {
                //     status: true,
                //     historyList: fetchHistoryList
                // }

                return getSuccess(fetchHistoryList);

            } else {
                throw new BadRequestException(AUTO_ERRORMSG.INVALID_REQUEST);
            }

        } catch (e) {
            console.log(e, "error in line 7168");
            throw new BadRequestException(AUTO_ERRORMSG.COMMON_ERROR_BLOCK);
        }
    }

    // serial number on UUID api
    async uuidProductList(pagination) {
        console.log(pagination, 'pagination')
        let skip: any;
        let getUUIDTableData: any;
        let getuuidTableList: any = [];
        let lastUUIDPaginateReportKey: any;
        let previousUUIDPaginateReportKey: any;
        let statusColor: any;
        if (pagination.paginator.nextPage === 0) {
            // console.log('userdetailData', pagination.paginator.nextPage);
            throw new BadRequestException(AUTO_ERRORMSG.INVALID_REQUEST);
        }
        // console.log(pagination, 'pagination')
        skip = ((pagination.paginator.nextPage * pagination.paginator.pageSize) - pagination.paginator.pageSize);
        // console.log(pagination.serialNumber, 'paginationserialNumber')
        let serialNum: any;
        if (pagination.serialNumber == "") {
            serialNum = { $nin: ["", null, "NA"] }
        } else {
            serialNum = { $nin: [null, 'NA', ""], $regex: pagination.serialNumber }//["/"+pagination.serialNumber+"/"] [`/${pagination.serialNumber}/`]  { $regex: pagination.serialNumber, $options: 'i' }
        }
        console.log(serialNum, 'serialNum')
        let colorStatus: any;

        // if (pagination.relistFlag == "") {
        colorStatus = [0, 1, -1, -2, 2, 3, 4, 5, 6, 7];
        // } else if (pagination.relistFlag == "new") {
        //     colorStatus = [0, 1, -1, -2];
        // } else if (pagination.relistFlag == "management") {
        //     colorStatus = [2, 3, 4, 5, 6, 7];
        // }
        console.log(colorStatus, 'colorStatus') //relistFlag: { $regex: pagination.relistFlag, $options: 'i' } 
        getUUIDTableData = await this.ProductDetails.find({ boxNumber: { $regex: pagination.boxNo, $options: 'i' }, partNumberTrim: { $regex: pagination.partNo, $options: 'i' }, partMake: { $regex: pagination.brand, $options: 'i' }, serialNumber: serialNum, status: { $in: colorStatus } }).skip(skip).limit(pagination.paginator.pageSize + 1).sort({ createdDate: -1 }).exec();
        console.log(getUUIDTableData.length, "getUUIDTableData");
        await Promise.all(getUUIDTableData.map(async (element, index) => {

            console.log(element.price, 'serialNumberElse');
            if (index < pagination.paginator.pageSize) {
                // let BlobUrl = Url.BlobURL;
                // let BlobContainerName = Url.BlobContainerName;
                let partImagesArry = [];
                element.partImages.forEach((element, index) => {
                    let containsData = element.URL.split('/');
                    console.log(containsData.length, 'containsData');
                    if (containsData.length == 4) {
                        let imgUrl = element.URL;
                        let dataImgId = {
                            'URL': imgUrl,
                            'id': index + 1
                        }
                        partImagesArry.push(dataImgId);

                    } else {
                        let dataImgId = {
                            'URL': element.URL,
                            'id': index + 1
                        }
                        console.log(dataImgId, 'dataImgId')
                        partImagesArry.push(dataImgId);
                    }

                    // let imgUrl = BlobUrl + BlobContainerName + '/' + element.URL;
                    // let dataImgId = {
                    //     'URL': imgUrl,
                    //     'id': index
                    // }
                    // partImagesArry.push(dataImgId);
                });

                var arrayPlacementData = [];
                var placementArray: any = [];
                if (element.placement != undefined) {
                    placementArray = element.placement.replace('NA', '').split(',');
                }
                // var placementArray = element.placement.replace('NA', '').split(',');
                for (var i = 0; i < placementArray.length; i++) {
                    if (placementArray[i] != '')
                        arrayPlacementData.push(({
                            'name': placementArray[i]
                        }));
                }
                var arrayNoteData = [];
                var noteArray: any = [];
                if (element.placement != undefined) {
                    noteArray = element.placement.replace('NA', '').split(',');
                }
                // var noteArray = element.notes.replace('NA', '').split(',');
                for (var i = 0; i < noteArray.length; i++) {
                    if (noteArray[i] != '')
                        arrayNoteData.push(({
                            'name': noteArray[i]
                        }));
                }
                let statusVlaue = await this.userDetailsModel.findOne({ _id: element.userId }).select({ "status": 1 }).exec();

                if (element.status == 0 || element.status == 1 || element.status == -1 || element.status == -2) {
                    statusColor = "Red";
                } else if (element.status == 2 || element.status == 3 || element.status == 4 || element.status == 5 || element.status == 6 || element.status == 7) {
                    statusColor = "Yellow";
                }

                // else if (element.status == 4 || element.status == 5) {
                //     statusColor = "Blue";
                // } else if (element.status == 6) {
                //     statusColor = "Green";
                // } else if (element.status == 7) {
                //     statusColor = "Purple";
                // }
                // let uuidData = {
                //     "partNumber": element.partNumber,
                //     "partNumberTrim": element.partNumberTrim,
                //     "partTitle": element.partTitle,
                //     'userStatus': statusVlaue.status,
                //     'partImages': partImagesArry,
                //     "userName": element.userName,
                //     "partMake": element.partMake,
                //     "boxNumber": element.boxNumber,
                //     "createdDate": element.createdDate,
                //     "status": element.status,
                //     "id": element._id,
                //     "placement": element.placement,
                //     "condition": element.condition,
                //     'notes': element.notes,
                //     'location': element.location == "" ? 'NA' : element.location,
                //     'partQuantity': element.partQuantity,
                //     'userId': element.userId,
                //     'country': element.partCountry,
                //     'modifiedDate': element.modifiedDate,
                //     'arrayPlacement': arrayPlacementData,
                //     'arrayNote': arrayNoteData,
                //     'texture': element.texture === undefined ? '' : element.texture,
                //     'color': element.color === undefined ? '' : element.color,
                //     'adminName': element.adminName,
                //     'adminNote': element.adminNote,
                //     'isLoadStatus': element.isLoadStatus == undefined ? 0 : element.isLoadStatus,
                //     'isProductStatus': element.isProductStatus == undefined ? 0 : element.isProductStatus,
                //     'isSelectedCheckBox': element.isSelectedCheckBox == undefined ? false : element.isSelectedCheckBox,
                //     'price': element.price == undefined ? 'NA' : element.price.replace(/\$/g, '').trim(),
                //     'relistFlag': statusColor,
                //     'serialNumberFlag': element.status == 6 || element.status == 7 ? (element.serialNumber && element.serialNumber != 'NA' ? element.serialNumber : '') : '',
                //     'serialNumber': element.serialNumber == null || element.serialNumber == undefined ? 'NA' : element.serialNumber,
                //     'uuid': element.uuid == null || element.uuid == undefined ? 'NA' : element.uuid,
                //     'totalQuantity': element.totalQuantity,
                //     'availableQuantity': element.availableQuantity,
                //     'ebayQuantity': element.ebayQuantity,
                //     'ecomQuantity': element.ecomQuantity
                // }

                let uuidData = {
                    _id: element._id,
                    status: element.status,
                    partNumber: element.partNumber,
                    partTitle: element.partTitle,
                    partQuantity: element.partQuantity,
                    userName: element.userName,
                    userId: element.userId,
                    partMake: element.partMake,
                    partCountry: element.partCountry,
                    baseImageURL: element.baseImageURL,
                    partImages: element.partImages,
                    location: element.location,
                    boxNumber: element.boxNumber,
                    color: toObjectArray(element.color),
                    placement: element.placement === undefined ? '' : element.placement,
                    condition: element.condition === undefined ? '' : element.condition,
                    conditionId: element.conditionId === undefined ? 0 : element.conditionId,
                    texture: toNameList(element.texture),
                    finish: toNameList(element.finish),
                    lbs: numberOrZero(element.lbs),
                    oz: numberOrZero(element.oz),
                    length: numberOrZero(element.length),
                    width: numberOrZero(element.width),
                    height: numberOrZero(element.height),
                    notes: element.notes,
                    createdDate: element.createdDate,
                    modifiedDate: element.modifiedDate,
                    serialNumber: element.serialNumber == null || element.serialNumber == undefined ? 'NA' : element.serialNumber,
                    uuid: element.uuid == null || element.uuid == undefined ? 'NA' : element.uuid,
                    availableQuantity: element.availableQuantity,
                    ebayQuantity: element.ebayQuantity,
                    totalQuantity: element.totalQuantity,
                    ...statusLabel(element.status, autoRelistedOf(element))
                }
                await getuuidTableList.push(uuidData)
            }

        }));
        if (getUUIDTableData.length - 1 == pagination.paginator.pageSize) {
            lastUUIDPaginateReportKey = pagination.paginator.nextPage + 1;
            previousUUIDPaginateReportKey = pagination.paginator.nextPage - 1;
        }
        else {
            lastUUIDPaginateReportKey = 0;
            previousUUIDPaginateReportKey = pagination.paginator.nextPage - 1;
        }
        let StatusNewList = {
            list: await getuuidTableList.sort(function (a, b) {
                return b.createdDate - a.createdDate;
            }),
            paginator: {
                pageSize: pagination.paginator.pageSize,
                pageNumber: pagination.paginator.nextPage + 1,
                totalPages: pagination.paginator.nextPage + 1,
                nextPage: lastUUIDPaginateReportKey,
                previousPage: previousUUIDPaginateReportKey
            }
        }
        return getSuccess(StatusNewList);
    }



    // async listWithoutLocation(searchText: any, userId: string) {
    //     var new1 = await this.usersService.ValidateUser(userId);
    //     console.log('hi', searchText);
    //     if (searchText.paginator.nextPage === 0)
    //         throw new BadRequestException(AUTO_ERRORMSG.NEXTPAGE_NOT_EXIST);
    //     var clapList = [];
    //     var room_condition;

    //     if (searchText.user != '')
    //         room_condition = mongoose.Types.ObjectId(searchText.user);
    //     else
    //         room_condition = { '$ne': null };


    //     var skip = ((searchText.paginator.nextPage * searchText.paginator.pageSize) - searchText.paginator.pageSize);
    //     const postclapLists = await this.ProductDetails.find({ boxNumber: { $regex: searchText.boxNo, $options: 'i' }, partNumberTrim: { $regex: searchText.partNo, $options: 'i' }, partMake: { $regex: searchText.brand, $options: 'i' }, partTitle: { $regex: searchText.partTitle, $options: 'i' }, location: {$in: ['NA', '']}, userId: room_condition, status: {$gte: 2} })
    //         .sort({ createdDate: 'desc' }).skip(skip).limit(searchText.paginator.pageSize + 1);
    //     let lastPaginateKey = 0;
    //     let previousPaginateKey = 0;

    //     console.log(postclapLists, 'postclapLists')

    //     await Promise.all(postclapLists.map(async (value, index) => {
    //         //  for (var t = 0; t < postclapLists.length; t++) {
    //         lastPaginateKey = value.createdDate;
    //         if (index < searchText.paginator.pageSize) {
    //             clapList.push({
    //                 _id: value._id,
    //                 status: value.status,
    //                 partNumber: value.partNumber,
    //                 partTitle: value.partTitle,
    //                 partQuantity: value.partQuantity,
    //                 userName: value.userName,
    //                 userId: value.userId,
    //                 partMake: value.partMake,
    //                 partCountry: value.partCountry,
    //                 baseImageURL: value.baseImageURL,
    //                 partImages: value.partImages,
    //                 location: value.location,
    //                 boxNumber: value.boxNumber,
    //                 color: value.color === undefined ? {} : value.color,
    //                 placement: value.placement === undefined ? '' : value.placement,
    //                 condition: value.condition === undefined ? '' : value.condition,
    //                 conditionId: value.conditionId === undefined ? 0 : value.conditionId,
    //                 texture: value.texture === undefined ? '' : value.texture,
    //                 notes: value.notes,
    //                 createdDate: value.createdDate,
    //                 modifiedDate: value.modifiedDate,
    //                 serialNumber : value.serialNumber && value.serialNumber != '' ? value.serialNumber : 'NA',
    //                 uuid: value.uuid && value.uuid != '' ? value.uuid : 'NA'
    //             });
    //         }
    //     }));

    //     if (postclapLists.length - 1 == searchText.paginator.pageSize) {
    //         lastPaginateKey = searchText.paginator.nextPage + 1;
    //         previousPaginateKey = searchText.paginator.nextPage - 1;
    //     }
    //     else {
    //         lastPaginateKey = 0;
    //         previousPaginateKey = searchText.paginator.nextPage - 1;
    //     }
    //     var result = {
    //         list: await clapList.sort(function (a, b) {
    //             return b.createdDate - a.createdDate;
    //         }),
    //         paginator: {
    //             pageSize: searchText.paginator.pageSize,
    //             pageNumber: searchText.paginator.nextPage + 1,
    //             totalPages: searchText.paginator.nextPage + 1,
    //             nextPage: lastPaginateKey,
    //             previousPage: previousPaginateKey,
    //         }
    //     };
    //     return getSuccess(result);
    // }

    async findpartDetails(userInfo: any, userId: string) {
        var new1 = await this.usersService.ValidateUser(userId);
        console.log('hi', new1);
        let postclapLists;
        if (userInfo.objectId && userInfo.objectId != '') {
            postclapLists = await this.ProductDetails.findOne({ _id: userInfo.objectId }).sort({ modifiedDate: 'desc' }).exec();
        } else {
            postclapLists = await this.ProductDetails.findOne({ partNumberTrim: userInfo.id }).sort({ modifiedDate: 'desc' }).exec();
        }
        console.log('hi', postclapLists);
        if (postclapLists === null) {
            throw await new HttpException(AUTO_ERRORMSG.POST_NOT_EXIST, HttpStatus.NOT_FOUND);
        }
        if (postclapLists.status == -1 || postclapLists.status == -2)
            throw await new HttpException(AUTO_ERRORMSG.POST_JUNK_EXIST, HttpStatus.CONFLICT);

        console.log('postclapLists', postclapLists.status);
        // In the app's shape, as getPartDetailsById and the list already answer. This
        // returned the raw document: colour as one object, texture as text, and finish,
        // weight and dimensions simply missing on a part that never had them - so the
        // same part looked different depending on which screen opened it (63101W060P,
        // reported 2026-12-07). Nothing is written; the stored record is unchanged.
        const detail = this.asAppDetail(postclapLists);
        // Whether this user may change eBay on restock, read now rather than from the login,
        // and false too while an order on the listing is not invoiced (spec 2026-12-11).
        Object.assign(detail, await this.ebayRestockFlags(detail, userId));
        if (!detail.serialNumber) detail.serialNumber = 'NA';
        if (!detail.uuid) detail.uuid = 'NA';
        // Always present, so the app never has to guard for them (2026-12-15).
        if (detail.boxNumber === undefined || detail.boxNumber === null) detail.boxNumber = '';
        if (detail.createdDate === undefined || detail.createdDate === null) detail.createdDate = 0;
        if (detail.modifiedDate === undefined || detail.modifiedDate === null) detail.modifiedDate = 0;

        return getSuccess(detail);
    }

    /**
     * One product document in the shape the app reads: colour, texture and finish as
     * lists, the five measurements as numbers (0 when none is recorded). A record written
     * by the original app holds the old shapes, so this is done on the way out; the
     * stored document is not touched.
     */
    asAppDetail(doc: any): any {
        // This returned the raw document before, so without normalising here the detail
        // screen would get a bare string for any record the migration has not converted
        // while /product/list returns an array for the same part.
        const detail: any = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
        detail.color = toObjectArray(detail.color);
        detail.texture = toNameList(detail.texture);
        detail.finish = toNameList(detail.finish);
        // Same zero-default as the list response, so a part looks the same on both screens.
        for (const f of ['lbs', 'oz', 'length', 'width', 'height']) detail[f] = numberOrZero(detail[f]);
        // The website's label and badge colours for this status, as /product/list gives them.
        Object.assign(detail, statusLabel(detail.status, detail.autoRelisted));
        return detail;
    }


    async findpartDetailsById(userInfo: any, userId: string) {
        var new1 = await this.usersService.ValidateUser(userId);
        console.log('hi', new1);
        let postclapLists = await this.ProductDetails.findOne({ _id: userInfo.id }).sort({ modifiedDate: 'desc' }).exec();
        console.log('hi', postclapLists);
        if (postclapLists === null) {
            throw await new HttpException(AUTO_ERRORMSG.POST_NOT_EXIST, HttpStatus.NOT_FOUND);
        }
        // if (postclapLists.status == 3)
        //     postclapLists.status = 2
        if (postclapLists.status >= -1)
            throw await new HttpException(AUTO_ERRORMSG.POST_JUNK_EXIST, HttpStatus.NOT_FOUND);
        console.log('postclapLists', postclapLists.status);

        // This returns the raw document, so without normalising here the detail screen
        // would get a bare string for any record the migration has not converted while
        // /product/list returns an array for the same part. Same record, two shapes,
        // depending which screen you opened.
        return getSuccess(this.asAppDetail(postclapLists));
    }

    async getBoxNo(userId: string) {
        var new1 = await this.usersService.ValidateUser(userId);
        console.log('hi', new1);
        let postclapLists = await this.ProductDetails.findOne({ userId: userId, clonedItem: { $ne: true } }).select({ "boxNumber": 1, "partMake": 1 }).sort({ createdDate: 'desc' }).exec();

        console.log('hi', postclapLists);

        return getSuccess(postclapLists);
    }


    async getUserList(userId: string) {
        var new1 = await this.usersService.ValidateUser(userId);
        console.log('hi', new1);
        //  let postclapLists = await this.ProductDetails.findOne({}).select({ "boxNumber": 1 }).sort({ createdDate: 'desc' }).exec();

        var connectionList = await this.ProductDetails.aggregate([
            {
                $match: {
                    $and: [{ "status": 0 }]
                }
            },
            {
                $group: {
                    _id: "$userId",
                    name: { $first: '$userName' },
                }
            }
        ]).exec();

        console.log('hi', connectionList);
        if (connectionList === null) {
            throw await new HttpException(AUTO_ERRORMSG.BOX_NOT_EXIST, HttpStatus.NOT_FOUND);
        }
        return getSuccess(connectionList);
    }


    /**
     * opts.quantityLogLater: updateProduct is about to change eBay, which moves the available
     * quantity again, so it writes the Available Quantity row itself once the figures are final.
     */
    async updateLocation(userInfo: any, userId: string, opts: { quantityLogLater?: boolean } = {}) {
        // Same shape check as addProduct. Without it a payload rejected on create would
        // be accepted on edit, which is the more common path of the two.
        validatePartFields(userInfo);

        var new1 = await this.usersService.ValidateUser(userId);
        console.log('login', new1);
        var list;
        const userDetil = await this.usersService.logInAuth(userId);
        if (userDetil) {
            // let postclapListArray = await this.ProductDetails.find({ partNumberTrim: userInfo.partTrim, partMake: userInfo.make }).sort({ modifiedDate: 'desc' }).exec();
            // console.log('line no 453 postclapListArray', postclapListArray );
            let postclapLists = await this.ProductDetails.findOne({ _id: userInfo.id }).sort({ modifiedDate: 'desc' }).exec();
            // let postclapLists = postclapListArray.find(x => x._id == userInfo.id);
            // console.log('line no 456 postclapLists', postclapLists );
            if (postclapLists === null) {
                throw await new HttpException(AUTO_ERRORMSG.POST_NOT_EXIST, HttpStatus.NOT_FOUND);
            }
            // if ((postclapLists.status == 2 || postclapLists.status == 3 || postclapLists.status == 4) && (postclapLists.itemID != null || postclapLists.itemID != undefined)) {
            //     if (postclapLists.location.length != 0)

            //         console.log('postclapLists', postclapLists.serialNumber);
            //     if (postclapLists.location != 'NA' || (postclapLists.serialNumber != undefined && postclapLists.serialNumber != 'NA'))
            //         throw await new HttpException(AUTO_ERRORMSG.POST_LISTED_EXIST, HttpStatus.NOT_FOUND);

            // }
            console.log('Welcome', postclapLists);
            const country = userInfo.partCountry == 'NA' ? 'NA' : userInfo.partCountry.toLowerCase().replace(/\b[a-z]/g, function (letter) { return letter.toUpperCase(); });

            let uuidRecord;
            if (postclapLists.serialNumber == '' || postclapLists.serialNumber == null ||
                postclapLists.serialNumber == undefined || postclapLists.serialNumber == 'NA') {
                if (userInfo.serialNumber && userInfo.serialNumber != '' && userInfo.serialNumber != 'NA') {
                    let alreadyExists = await this.ProductDetails.find({ serialNumber: userInfo.serialNumber }).sort({ modifiedDate: 'desc' }).count();
                    if (alreadyExists && alreadyExists > 0) {
                        throw await new HttpException(AUTO_ERRORMSG.SERIAL_NUMBER_EXIST, HttpStatus.BAD_REQUEST);
                    } else {
                        uuidRecord = await this.uuids.findOne({ type: userInfo.serialNumber });
                        if (uuidRecord == null) {
                            throw await new HttpException(AUTO_ERRORMSG.UUID_DOES_NOT_MATCH_FOR_SERIAL_NUMBER, HttpStatus.BAD_REQUEST);
                        } else {
                            let createLog = await this.serialNumberLogsModel.create({
                                createdDate: getDate(),
                                modifiedDate: getDate(),
                                partNumber: postclapLists.partNumberTrim,
                                serialNumber: userInfo.serialNumber,
                                type: 1,
                                description: 'Serial number attached to a part number'
                            });
                        }
                    }
                }
            } else {
                if (postclapLists.uuid == '' || postclapLists.uuid == null ||
                    postclapLists.uuid == undefined || postclapLists.uuid == 'NA') {
                    uuidRecord = await this.uuids.findOne({ type: userInfo.serialNumber });
                    if (uuidRecord == null) {
                        throw await new HttpException(AUTO_ERRORMSG.UUID_DOES_NOT_MATCH_FOR_SERIAL_NUMBER, HttpStatus.BAD_REQUEST);
                    }
                }
            }

            // if (userInfo.condition == "New, flawed" && !userInfo.notes.includes('New OEM less the box never installed')) {
            //     userInfo.notes = userInfo.notes + ', ' + 'New OEM less the box never installed'
            // }
            //let color = postclapListArray && postclapListArray.length > 0 ? this.getColor(postclapListArray) : 'Red';

            await this.ProductDetails.updateOne({
                _id: userInfo.id,
            }, {
                userName: userDetil.displayName,
                status: postclapLists.status >= 2 ? postclapLists.status : 1,
                partTitle: userInfo.partTitle,
                partQuantity: postclapLists.status > 1 ? +postclapLists.partQuantity : (+postclapLists.totalQuantity + (+userInfo.partQuantity)),
                partCountry: country,
                baseImageURL: userInfo.baseImageURL,
                partImages: userInfo.partImages,
                location: userInfo.location,
                boxNumber: userInfo.boxNumber,
                // The edit path (/product/updateProduct). It has to normalise exactly as
                // /product/addProduct does - otherwise editing any field on a migrated
                // product writes the old shape straight back over color and texture.
                color: toObjectArray(userInfo.color),
                placement: userInfo.placement.replace(/\s?$/, ''),
                condition: userInfo.condition,
                conditionId: userInfo.conditionId,
                notes: userInfo.notes,
                texture: toStringArray(userInfo.texture),
                finish: toStringArray(userInfo.finish),
                ...measurementFields(userInfo),
                // relistFlag: color,
                modifiedDate: getDate(),
                serialNumber: userInfo.serialNumber ? userInfo.serialNumber : (postclapLists.serialNumber ? postclapLists.serialNumber : 'NA'),
                uuid: userInfo.serialNumber && uuidRecord ? uuidRecord.uuid : (postclapLists.uuid ? postclapLists.uuid : 'NA'),
                // Added with $inc, not as "what was read + n": two saves close together (or a
                // relist updating the same record) no longer overwrite each other's figures. A
                // missing partQuantity adds 0 instead of writing NaN.
                $inc: { totalQuantity: Number(userInfo.partQuantity) || 0, availableQuantity: Number(userInfo.partQuantity) || 0 },
            }).exec();

            // The app sends its own `changes`; finish and the five measurements are also
            // derived here from the record as it was BEFORE this update, so they reach the
            // history without waiting for an app release and a client that does not send
            // them cannot leave a gap.
            //
            // These two overlap - the app sends finish as well - and concatenating them
            // wrote that change twice, under two different activityIds. mergeActivityChanges
            // drops the app's copy of any field the server derives; see partFields.ts for
            // why the server's Id has to be the one that survives.
            //
            // postclapLists is the pre-update document; it must stay read here, above the
            // updateOne, or the comparison is against the values just written.
            //
            // Available Quantity is the server's row (Id 20): the $inc above, from the record
            // as it was.
            const availableBefore = Number(postclapLists.availableQuantity) || 0;
            this.createActivityLog(
                [
                    ...mergeActivityChanges(userInfo.changes, deriveFieldChanges(postclapLists, userInfo)),
                    ...(opts.quantityLogLater ? [] : quantityActivity(AVAILABLE_QUANTITY_ACTIVITY, availableBefore, availableBefore + (Number(userInfo.partQuantity) || 0))),
                ],
                userId, userDetil.displayName, userInfo.id,
            );
            if (userInfo.partQuantity && +userInfo.partQuantity != 0) {
                let trackHistory = await this.stockHistoryModel.create({
                    partNumberSubId: userInfo.id,
                    partNumber: userInfo.partNumber,
                    createdDate: getDate(),
                    modifiedDate: getDate(),
                    quantityChange: +userInfo.partQuantity,
                    currentQuantity: +postclapLists.totalQuantity + (+userInfo.partQuantity),
                    oldQuantity: +postclapLists.totalQuantity,
                    description: mobileStockChangeMessage(+userInfo.partQuantity),
                    type: 'User',
                    Name: userDetil.displayName
                });
            }

            // let stockDetails = await this.filteredStockModel.find({ partNumber: postclapLists.partNumberTrim }).exec();
            // console.log(stockDetails, "stockDetails");
            // if (stockDetails && stockDetails.length == 1) {
            //     let stockDetailsSubIdValue = stockDetails[0].subIdArrayValue.filter(x => x.subId.toString() != userInfo.id.toString());
            //     let subIdArrayMatchingValue = stockDetails[0].subIdArrayValue.filter(x => x.subId.toString() == userInfo.id.toString());
            //     let totalQuantity = (+stockDetails[0].totalQuantity) + (+userInfo.partQuantity);
            //     let availableQuantity = (+stockDetails[0].availableQuantity) + (+userInfo.partQuantity);
            //     let quantityDiff = +userInfo.partQuantity;
            //     if (subIdArrayMatchingValue && subIdArrayMatchingValue.length > 0) {
            //         quantityDiff = +userInfo.partQuantity;
            //         subIdArrayMatchingValue[0].totalQuantity = +subIdArrayMatchingValue[0].totalQuantity + (+userInfo.partQuantity);
            //         subIdArrayMatchingValue[0].availableQuantity = +subIdArrayMatchingValue[0].totalQuantity - (+subIdArrayMatchingValue[0].ebayQuantity);
            //         subIdArrayMatchingValue[0].boxNumber = userInfo.boxNumber;
            //         subIdArrayMatchingValue[0].location = userInfo.location;
            //         stockDetailsSubIdValue.push(subIdArrayMatchingValue[0]);
            //     } else {
            //         quantityDiff = +userInfo.partQuantity;
            //         stockDetailsSubIdValue.push({
            //             subId: userInfo.id,
            //             createdDate: getDate(),
            //             modifiedDate: getDate(),
            //             interChange: '',
            //             partNumber: postclapLists.partNumberTrim,
            //             partMake: postclapLists.partMake,
            //             boxNumber: userInfo.boxNumber,
            //             location: userInfo.location,
            //             status: postclapLists.status,
            //             itemId: postclapLists.itemID,
            //             totalQuantity: +postclapLists.totalQuantity + (+userInfo.partQuantity),
            //             availableQuantity: +postclapLists.availableQuantity + (+userInfo.partQuantity),
            //             ebayQuantity: +postclapLists.ebayQuantity,
            //             ecomQuantity: 0,
            //             // baseImageURL : userInfo.baseImageURL
            //         });
            //     }
            //     let updateFilteredData = await this.filteredStockModel.updateOne({ partNumber: postclapLists.partNumberTrim }, {
            //         $set: {
            //             modifiedData: getDate(),
            //             totalQuantity: totalQuantity,
            //             availableQuantity: availableQuantity,
            //             subIdArrayValue: stockDetailsSubIdValue
            //         }
            //     });
            //     if (updateFilteredData && quantityDiff != 0) {
            //         userInfo.quantityDiff = quantityDiff;
            //         userInfo.oldQuantity = (+postclapLists.totalQuantity);
            //         userInfo.partNumber = postclapLists.partNumberTrim;
            //         userInfo.newQuantity = (+postclapLists.totalQuantity) + (+userInfo.partQuantity);
            //         userInfo.description = "(" + (+userInfo.partQuantity) + ")" + stockHistoryMsg.QUANTITY_INCREASED_THROUGH_MOBILE;
            //         await this.updateHistory(userInfo);
            //     }

            // }
            // else {
            //     let nonFilteredStock: any = this.NonFilterStockModel.find({ splittedPartNumber : postclapLists.partNumberTrim}).exec();
            //     let newQuantity = (+nonFilteredStock[0].totalQuantity) + ((+postclapLists.totalQuantity) + (+userInfo.partQuantity));
            //     if (nonFilteredStock && nonFilteredStock.length == 1) {
            //         let subIdArray = [
            //             {
            //                 subId: userInfo.id,
            //                 createdDate: getDate(),
            //                 interChange: nonFilteredStock[0].interChange,
            //                 partNumber: postclapLists.partNumberTrim,
            //                 partMake: userInfo.partMake,
            //                 boxNumber: userInfo.boxNumber,
            //                 location: userInfo.location,
            //                 status: postclapLists.status,
            //                 itemId: postclapLists.itemID,
            //                 totalQuantity: newQuantity,
            //                 availableQuantity: newQuantity,
            //                 ebayQuantity: postclapLists.ebayQuantity,
            //                 ecomQuantity: 0
            //             }
            //         ];
            //         let createFilteredData = await this.filteredStockModel.create({
            //             createdDate: getDate(),
            //             modifiedDate: getDate(),
            //             interChange: '',
            //             partNumber: postclapLists.partNumberTrim,
            //             location: userInfo.location,
            //             totalQuantity: newQuantity,
            //             availableQuantity: newQuantity,
            //             ebayQuantity: postclapLists.ebayQuantity,
            //             ecomQuantity: 0,
            //             subIdArrayValue: subIdArray
            //         })
            //         if (createFilteredData) {
            //             let deleteNonFilteredData = await this.NonFilterStockModel.deleteOne({_id : mongoose.Types.ObjectId(nonFilteredStock[0]._id)})
            //             userInfo.partNumber = postclapLists.partNumberTrim;
            //             userInfo.oldQuantity = postclapLists.totalQuantity;
            //             userInfo.newQuantity = newQuantity;
            //             userInfo.quantityDiff = newQuantity - postclapLists.totalQuantity;
            //             userInfo.description = userInfo.quantityDiff > 0 ? 'Quantity increased and moved to Stock while Mobile edit' : 'Quantity decreased and moved to Stock while Mobile edit'
            //             this.updateHistory(userInfo);
            //         }
            //     }               

            // }

            list = {
                status: 1,
                message: "Updated Sucessfully"
            }
        }
        else {
            throw new BadRequestException(AUTO_ERRORMSG.USER_NOT_EXIST)
        }
        return getSuccess(list);
    }


    /** A record's quantities as they are now; null when it cannot be read. */
    async quantities(id: any): Promise<{ availableQuantity: number; ebayQuantity: number } | null> {
        const p: any = await this.ProductDetails.findById(id).select({ availableQuantity: 1, ebayQuantity: 1 }).lean().exec().catch(() => null);
        return p ? { availableQuantity: Number(p.availableQuantity) || 0, ebayQuantity: Number(p.ebayQuantity) || 0 } : null;
    }

    /**
     * The activity rows for a restock that also changed eBay, written once everything is
     * final: Available Quantity on the scanned record (the stock added, then the revise's
     * total - eBay - website), and eBay Quantity on the record that holds the listing: the
     * scanned one for a revise, the new record a relist creates (0 -> its quantity).
     * Nothing about eBay when eBay did not take the change; the available row still is.
     */
    async logRestockQuantities(id: string, before: any, ebay: any, userId: string, name: string) {
        const after = await this.quantities(id);
        if (before && after) {
            await this.createActivityLog(quantityActivity(AVAILABLE_QUANTITY_ACTIVITY, before.availableQuantity, after.availableQuantity), userId, name, id);
        }
        if (!ebay?.ebayUpdated || !Number.isFinite(Number(ebay.ebayQuantity))) return;
        if (ebay.action === 'relist') {
            await this.createActivityLog(quantityActivity(EBAY_QUANTITY_ACTIVITY, 0, ebay.ebayQuantity), userId, name, ebay.newProductId || id);
        } else if (before) {
            await this.createActivityLog(quantityActivity(EBAY_QUANTITY_ACTIVITY, before.ebayQuantity, ebay.ebayQuantity), userId, name, id);
        }
    }

    async createActivityLog(data: any, userId: string, name: string, id: string) {
        await Promise.all(data.map(async (value, index) => {

            if (value.value != '' && value.Id != 7) {
                console.log('colors', index, value)
                var user = await this.ProductActivityLog.create({
                    userId: userId,
                    userName: name,
                    partId: id,
                    status: 1,
                    role: "User",
                    value: value.Id == 7 ? "" : value.value,
                    createdDate: getDate(),
                    modifiedDate: getDate(),
                    activityId: value.Id,
                    activityName: value.name,
                    colorValue: value.Id == 7 ? value.colorValue : [],
                });
            }
            else if (value.Id == 7) {
                console.log('colorValue', index, value.colorValue.length)
                if (value.colorValue.length != 0)
                    var user = await this.ProductActivityLog.create({
                        userId: userId,
                        userName: name,
                        partId: id,
                        status: 1,
                        role: "User",
                        value: value.Id == 7 ? "" : value.value,
                        createdDate: getDate(),
                        modifiedDate: getDate(),
                        activityId: value.Id,
                        activityName: value.name,
                        colorValue: value.Id == 7 ? value.colorValue : [],
                    });
            }
        }));

    }

    async getActivitylist(searchText: any, userId: string) {
        var new1 = await this.usersService.ValidateUser(userId);
        console.log('hi', searchText);
        if (searchText.paginator.nextPage === 0)
            throw new BadRequestException(AUTO_ERRORMSG.NEXTPAGE_NOT_EXIST);
        var clapList = [];
        var room_condition;

        if (searchText.activityId === undefined || searchText.activityId.length == 0)
            room_condition = { '$ne': 0 };
        else
            room_condition = { $in: searchText.activityId };


        var skip = ((searchText.paginator.nextPage * searchText.paginator.pageSize) - searchText.paginator.pageSize);
        // A part with no id has no activity: an empty page, through the same paging below,
        // rather than a CastError on partId "" (Sentry AUTOCHECKER-5, part-id.ts).
        const postclapLists: any[] = isPartId(searchText.id)
            ? await this.ProductActivityLog.find({ activityId: room_condition, partId: searchText.id })
                .sort({ createdDate: 'desc' }).skip(skip).limit(searchText.paginator.pageSize + 1)
            : [];
        let lastPaginateKey = 0;
        let previousPaginateKey = 0;

        await Promise.all(postclapLists.map(async (value, index) => {
            //  for (var t = 0; t < postclapLists.length; t++) {
            lastPaginateKey = value.createdDate;
            if (index < searchText.paginator.pageSize) {
                clapList.push({
                    activityId: value.activityId,
                    userName: value.userName,
                    value: value.activityId == 7 ? "" : value.value,
                    colorValue: value.activityId == 7 ? value.colorValue : [],
                    activityName: value.activityName,
                    role: value.role,
                    createdDate: value.createdDate
                });
            }
        }));

        if (postclapLists.length - 1 == searchText.paginator.pageSize) {
            lastPaginateKey = searchText.paginator.nextPage + 1;
            previousPaginateKey = searchText.paginator.nextPage - 1;
        }
        else {
            lastPaginateKey = 0;
            previousPaginateKey = searchText.paginator.nextPage - 1;
        }
        var result = {
            list: await clapList.sort(function (a, b) {
                return b.createdDate - a.createdDate;
            }),
            paginator: {
                pageSize: searchText.paginator.pageSize,
                pageNumber: searchText.paginator.nextPage + 1,
                totalPages: searchText.paginator.nextPage + 1,
                nextPage: lastPaginateKey,
                previousPage: previousPaginateKey,
            }
        };
        return getSuccess(result);
    }

    async getActivityStatus(data: any, userId: string) {
        var new1 = await this.usersService.ValidateUser(userId);
        console.log('hi', new1);
        // A part with no id (not saved yet) has no activity. Querying with "" threw a
        // CastError and failed the request (Sentry AUTOCHECKER-5) - see part-id.ts.
        let postclapLists = isPartId(data?.partId)
            ? await this.ProductActivityLog.find({ partId: data.partId }).select({ "boxNumber": 1 }).count().exec()
            : 0;
        console.log('hi', postclapLists);

        return getSuccess(postclapLists);
    }

    // ── restock -> eBay ────────────────────────────────────────────────────────

    /**
     * The user's eBay permission, read now. Any failure to read it means no, and so does the
     * server-wide MOBILE_EBAY_UPDATES switch being off (ebay-switch.ts).
     */
    async canUpdateEbay(userId: string): Promise<boolean> {
        if (!mobileEbayUpdatesEnabled()) return false;
        try {
            const u: any = await this.userDetailsModel.findById(userId).select({ canUpdateEbay: 1 }).lean().exec();
            return u?.canUpdateEbay === true;
        } catch {
            return false;
        }
    }

    /**
     * partStatus's eBay flags. canUpdateEbay is the user's permission AND no pending order:
     * an order on the listing that is not invoiced yet locks the eBay quantity, as the
     * website's Edit Quantity does (spec 2026-12-11; reported on SIVA1, order 15-15569-72197,
     * which answered canUpdateEbay true). AdminAPI's check decides the order, the same one
     * restockCheck and updateProduct ask, so the three cannot disagree.
     *
     * Asked only for a permitted user and a listing that can hold an order (listed, revised,
     * relisted, ended, sold), so any other scan costs nothing extra. AdminAPI unreachable leaves the permission as it
     * is: restockCheck and updateProduct ask again and refuse an order there.
     */
    async ebayRestockFlags(part: any, userId: string): Promise<{ canUpdateEbay: boolean; hasPendingOrder: boolean; ebayMessage: string }> {
        const flags = { canUpdateEbay: await this.canUpdateEbay(userId), hasPendingOrder: false, ebayMessage: '' };
        if (!flags.canUpdateEbay || !part?._id || !String(part.itemID ?? '').trim() || !ORDER_LISTING_STATUSES.includes(Number(part.status))) return flags;
        try {
            const decision: any = await adminRestock.check(String(part._id), 0);
            if (decision?.code === 'ORDER_PENDING') {
                return { canUpdateEbay: false, hasPendingOrder: true, ebayMessage: String(decision.message ?? '') };
            }
        } catch (e) {
            console.error('partStatus order check:', (e as Error)?.message ?? e);
        }
        return flags;
    }

    /**
     * product/restockCheck - the app asks when the user taps Next on a restock: may eBay be
     * changed, and to what quantity? Deleted parts and listings ended more than 90 days ago
     * are refused with an error (decided 2026-12-11). Everything else answers, including a
     * locked field (pending order) the app shows read-only.
     */
    async restockCheck(userInfo: any, userId: string) {
        await this.usersService.ValidateUser(userId);
        const id = String(userInfo?.id ?? '').trim();
        if (!id) throw new HttpException('The part id is required.', HttpStatus.BAD_REQUEST);
        if (!(await this.canUpdateEbay(userId))) {
            const message = mobileEbayUpdatesEnabled()
                ? 'You are not allowed to change eBay. The stock is added to the inventory only.'
                : EBAY_UPDATES_OFF_MESSAGE;
            return getSuccess({ canUpdateEbay: false, action: 'none', ebayEditable: false, message });
        }
        let decision;
        try {
            decision = await adminRestock.check(id, Math.trunc(Number(userInfo?.partQuantity)) || 0);
        } catch (e) {
            console.error('restockCheck:', (e as Error)?.message ?? e);
            return getSuccess({ canUpdateEbay: true, action: 'none', ebayEditable: false, code: 'EBAY_UNAVAILABLE', message: 'eBay cannot be checked right now. The stock can still be added.' });
        }
        if (decision.blocked) throw new HttpException(decision.message, HttpStatus.BAD_REQUEST);
        return getSuccess({ canUpdateEbay: true, ...decision });
    }

    /**
     * product/updateProduct. Without ebayQuantity and requestId it is exactly updateLocation,
     * as every app version before this one sends it.
     *
     * With ebayQuantity: checked first (permission, AdminAPI's check, the quantity), so a
     * refusal adds nothing; then the stock is added; then AdminAPI changes eBay. If eBay
     * fails at that point the stock stays added (it is on the shelf) and the reply says so.
     *
     * With requestId: a repeat of the same requestId returns the first answer and adds nothing.
     */
    async updateProduct(userInfo: any, userId: string) {
        const req = readRestockRequest(userInfo);
        if (req.ebayQuantity === null && !req.requestId) return this.updateLocation(userInfo, userId);

        if (req.requestId && !REQUEST_ID.test(req.requestId)) throw new HttpException('requestId must be 8-100 letters, digits, ".", "_", ":" or "-".', HttpStatus.BAD_REQUEST);
        if (req.ebayQuantity !== null && !req.requestId) throw new HttpException('requestId is required with ebayQuantity.', HttpStatus.BAD_REQUEST);
        await this.usersService.ValidateUser(userId);

        // Claim the requestId. The unique index makes two concurrent copies of one request
        // impossible: the second insert fails and reads the first one's state.
        try {
            await this.restockRequests.create({ requestId: req.requestId, userId: String(userId), productId: String(userInfo?.id ?? ''), status: 'pending', createdDate: getDate(), modifiedDate: getDate() });
        } catch (e) {
            if ((e as any)?.code !== 11000) throw e;
            const seen: any = await this.restockRequests.findOne({ requestId: req.requestId }).lean().exec();
            if (seen?.status === 'done' && seen.response) return seen.response;
            throw new HttpException('This restock is already being saved. Wait a moment, then check the part.', HttpStatus.CONFLICT);
        }
        const release = () => this.restockRequests.deleteOne({ requestId: req.requestId, status: 'pending' }).exec().catch(() => undefined);

        let answer: any;
        try {
            if (req.ebayQuantity !== null) {
                if (!(await this.canUpdateEbay(userId))) {
                    throw new HttpException(mobileEbayUpdatesEnabled() ? 'You are not allowed to change eBay.' : EBAY_UPDATES_OFF_MESSAGE, HttpStatus.FORBIDDEN);
                }
                let decision;
                try {
                    decision = await adminRestock.check(String(userInfo.id), req.addQuantity);
                } catch (e) {
                    if (e instanceof AdminRestockUnavailable) throw new HttpException('eBay cannot be checked right now. Save without the eBay quantity, or try again.', HttpStatus.SERVICE_UNAVAILABLE);
                    throw e;
                }
                const problem = ebayRequestProblem(decision, req.ebayQuantity);
                if (problem) throw new HttpException(problem, HttpStatus.BAD_REQUEST);
            }

            const before: any = req.ebayQuantity !== null ? await this.quantities(userInfo.id) : null;
            answer = await this.updateLocation(userInfo, userId, { quantityLogLater: req.ebayQuantity !== null });

            if (req.ebayQuantity !== null) {
                const user: any = await this.userDetailsModel.findById(userId).select({ displayName: 1 }).lean().exec().catch(() => null);
                let ebay;
                try {
                    ebay = await adminRestock.apply(String(userInfo.id), req.ebayQuantity, `${user?.displayName ?? 'Mobile user'} (mobile)`);
                } catch (e) {
                    console.error('updateProduct: eBay apply failed', (e as Error)?.message ?? e);
                    ebay = { status: false, action: 'none', ebayUpdated: false, message: 'The stock is added, but eBay could not be reached. Ask the office to update the listing.' };
                }
                answer = { ...answer, data: { ...answer.data, ebay } };
                await this.logRestockQuantities(String(userInfo.id), before, ebay, userId, user?.displayName ?? 'Mobile user')
                    .catch((e) => console.error('updateProduct: quantity activity', (e as Error)?.message ?? e));
            }
        } catch (e) {
            // Nothing was added (every refusal comes before updateLocation, which writes last):
            // free the requestId so the app may try again.
            if (!answer) await release();
            throw e;
        }
        await this.restockRequests.updateOne({ requestId: req.requestId }, { $set: { status: 'done', response: answer, modifiedDate: getDate() } }).exec().catch(() => undefined);
        return answer;
    }

    async partSearch(userInfo: any, userId: string) {
        var new1 = await this.usersService.ValidateUser(userId);
        console.log('hi', userInfo);
        // As partNumberTrim is stored: no dashes, underscores or spaces.
        let searchValue = normalizePartNumber(userInfo.partNo);
        // "000" has no digits left once the zeros go: search it as typed.
        let numericSearchValue = searchValue.replace(/^0+/, "") || searchValue;
        // Nothing to search for: an empty list (Atlas Search refuses an empty query).
        if (!searchValue) return getSuccess([]);
        try {
            let result = await this.ProductDetails.aggregate([
                {
                    "$search": {
                        "index": "partsearch",
                        "compound": {
                            "should": [
                                {
                                    "autocomplete": {
                                        "path": "partNumberTrim",
                                        "query": searchValue
                                    }
                                },
                                {
                                    "autocomplete": {
                                        "path": "partNumberTrim",
                                        "query": numericSearchValue
                                    }
                                },
                                {
                                    "autocomplete": {
                                        "path": "partNumberTrim",
                                        "query": `0${searchValue}`
                                    }
                                }
                            ],
                            "minimumShouldMatch": 1
                        }

                    }
                },
                // Atlas autocomplete finds candidates fast but loosely; keep only the part
                // numbers that BEGIN with what was typed (part-number-search.ts, 2026-12-17).
                { $match: { partNumberTrim: partNumberCondition(searchValue) } },
                // The sort used to run
                // AFTER a $project that had already dropped createdDate, so it sorted on
                // nothing, and the $group that followed (one group per _id - a no-op) handed
                // the rows back in no fixed order: searching 63101W060P returned the 2023
                // ended copy first on one call and the live relisted one first on the next
                // (measured on production, 2026-12-07). Reply shape unchanged.
                // Trimmed BEFORE the sort, keeping createdDate: a broad prefix can match
                // thousands of parts, and sorting whole documents would hold them all in memory.
                { $project: { partNumberTrim: 1, condition: 1, status: 1, autoRelisted: 1, createdDate: 1, modifiedDate: 1, boxNumber: 1, itemUploadDate: 1,
                    pnLength: { $strLenCP: { $ifNull: ['$partNumberTrim', ''] } }, pnSort: { $toUpper: { $ifNull: ['$partNumberTrim', ''] } } } },
                // The closest part number first - the exact one, then longer ones, A to Z
                // (TEST123, TEST12345, TEST1234567) - and each part number's copies newest
                // first, as before.
                { $sort: { pnLength: 1, pnSort: 1, createdDate: -1, _id: -1 } },
                // lastListedDate: when it last went on eBay (seconds), for the restock screen; absent if never.
                // boxNumber, createdDate, modifiedDate for the app (2026-12-15).
                { $project: { _id: 1, partNumber: '$partNumberTrim', condition: 1, status: 1, autoRelisted: 1, boxNumber: 1, createdDate: 1, modifiedDate: 1, lastListedDate: '$itemUploadDate' } },
            ]);
            // The website's label and badge colours per row. autoRelisted was carried only to
            // tell Re6M from Relisted; the reply keeps its old fields plus these two.
            // The three are always present, "" / 0 when a record has none, as partStatus does.
            result = result.map(({ autoRelisted, ...row }) => ({
                ...row,
                boxNumber: row.boxNumber ?? '',
                createdDate: row.createdDate ?? 0,
                modifiedDate: row.modifiedDate ?? 0,
                ...statusLabel(row.status, autoRelisted),
                // The date the app shows beside the status: the record's last change
                // (modifiedDate), as the client knows it (manager's decision, 2026-12-17).
                statusDate: row.modifiedDate ?? 0,
            }));

            console.log('result', result);
            // let getColorCode = await result.map(async(x: any) => {
            //     console.log(x, "x in line 962");
            //   if(x && x.partNumber) {
            //     let matchingParts = await this.ProductDetails.find({partNumberTrim : x.partNumber}).select({status: 1}).exec();
            //     console.log(matchingParts, "matchingParts");
            //     let color = this.getColor(matchingParts);
            //     console.log(color, "color in line 967");
            //     console.log(colorCode[color], "colorCode[color]");
            //     x['colorCode'] = colorCode[color];
            //     console.log(x.colorCode, "colorcode");
            //   }
            // })
            // let results = await Promise.all(getColorCode);
            return getSuccess(result);
        } catch (e) {
            throw await new HttpException(e.message, HttpStatus.NOT_FOUND);
        }
    }

    async loadNewInventory() {

        let moveToStockList = await this.ProductDetails.find({ addedToStock: false, status: { $in: [0, 1] } }).sort({ modifiedDate: 'desc' }).limit(5).exec();

        await moveToStockList.forEach(async (userInfo) => {

            let partTrim: any;
            let superSeedListById = await this.superSeededPartDetails.findOne({ SuperSeedList: { $regex: userInfo.partNumberTrim, $options: 'i' } }).exec();

            if (superSeedListById != null) {
                partTrim = superSeedListById.BasePart;
            }
            else {
                partTrim = userInfo.partNumberTrim;
            }

            console.log('partNumber', partTrim);
            let stockDetails = await this.filteredStockModel.find({ partNumber: partTrim }).exec();

            if (stockDetails && stockDetails.length == 1) {
                let stockDetailsSubIdValue = stockDetails[0].subIdArrayValue.filter(x => x.subId.toString() != userInfo._id.toString());

                let subIdArrayMatchingValue = stockDetails[0].subIdArrayValue.filter(x => x.subId.toString() == userInfo._id.toString());

                let totalQuantity = 0;
                let availableQuantity = 0;
                if (subIdArrayMatchingValue && subIdArrayMatchingValue.length > 0) {
                    totalQuantity = ((+stockDetails[0].totalQuantity) - (+subIdArrayMatchingValue[0].totalQuantity)) + (+userInfo.partQuantity);
                    availableQuantity = (totalQuantity - (+stockDetails[0].ebayQuantity));
                    subIdArrayMatchingValue[0].totalQuantity = (+userInfo.partQuantity);
                    subIdArrayMatchingValue[0].availableQuantity = (+userInfo.partQuantity) - (+subIdArrayMatchingValue[0].ebayQuantity);
                    stockDetailsSubIdValue.push(subIdArrayMatchingValue[0]);
                } else {
                    totalQuantity = (+stockDetails[0].totalQuantity) + (+userInfo.partQuantity);
                    availableQuantity = (+stockDetails[0].availableQuantity) + (+userInfo.partQuantity);
                    stockDetailsSubIdValue.push({
                        subId: userInfo._id,
                        createdDate: getDate(),
                        modifiedDate: getDate(),
                        interChange: '',
                        partNumber: partTrim,
                        partMake: userInfo.partMake,
                        boxNumber: userInfo.boxNumber,
                        location: userInfo.location,
                        status: 0,
                        itemId: '',
                        totalQuantity: +userInfo.partQuantity,
                        availableQuantity: +userInfo.partQuantity,
                        ebayQuantity: 0,
                        ecomQuantity: 0,
                        //baseImageURL :userInfo.baseImageURL
                    });
                    console.log(stockDetailsSubIdValue, "stockDetailsSubIdValue in line no 212");
                }

                let updateFilteredData = await this.filteredStockModel.updateOne({ partNumber: partTrim }, {
                    $set: {
                        modifiedDate: getDate(),
                        totalQuantity: totalQuantity.toString(),
                        availableQuantity: availableQuantity.toString(),
                        subIdArrayValue: stockDetailsSubIdValue
                    }
                }).exec();
                //console.log(updateFilteredData, "updateFilteredData");
                if (updateFilteredData) {
                    userInfo.partNumber = partTrim;
                    userInfo.id = userInfo._id;
                    userInfo.oldQuantity = 0;
                    userInfo.newQuantity = +userInfo.partQuantity;
                    userInfo.quantityDiff = +userInfo.partQuantity;
                    userInfo.description = stockHistoryMsg.ADDED_STOCK_FROM_MOBILE;
                    await this.updateHistory(userInfo);
                }
            } else {
                //let postclapLists = await this.ProductDetails.find({ partNumberTrim: partTrim}).sort({ modifiedDate: 'desc' }).exec();
                //console.log(postclapLists,'postclapLists');
                if (userInfo && userInfo.length == 0) {
                    let nonFilteredStock: any = await this.NonFilterStockModel.find({ description: { $regex: partTrim.replace(/-|_|\s/g, "").trim(), $options: 'i' } }).exec();
                    //console.log(nonFilteredStock, "nonFilteredStock");
                    if (nonFilteredStock && nonFilteredStock.length == 1) {
                        let subIdArray = [
                            {
                                subId: userInfo._id,
                                createdDate: getDate(),
                                interChange: nonFilteredStock[0].interChange,
                                partNumber: partTrim,
                                partMake: userInfo.partMake,
                                boxNumber: userInfo.boxNumber,
                                location: userInfo.location,
                                status: 0,
                                itemId: '',
                                totalQuantity: (+nonFilteredStock[0].totalQuantity) + (+userInfo.partQuantity),
                                availableQuantity: (+nonFilteredStock[0].totalQuantity) + (+userInfo.partQuantity),
                                ebayQuantity: 0,
                                ecomQuantity: 0,
                                // baseImageURL: userInfo.baseImageURL,
                                nonFilterRows: [
                                    {
                                        stockId: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0]._id ? nonFilteredStock[0]._id : '',
                                        interChange: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].interChange ? nonFilteredStock[0].interChange : '',
                                        partNumber: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].partNumber ? nonFilteredStock[0].partNumber : '',
                                        totalQuantity: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].totalQuantity ? nonFilteredStock[0].totalQuantity : '',
                                        location: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].location ? nonFilteredStock[0].location : '',
                                        splittedPartNumber: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].splittedPartNumber ? nonFilteredStock[0].splittedPartNumber : ''
                                    }
                                ]
                            }
                        ];
                        //console.log(subIdArray, "subIdArray");
                        let createFilteredData = await this.filteredStockModel.create({
                            createdDate: getDate(),
                            modifiedDate: getDate(),
                            interChange: nonFilteredStock[0].interChange,
                            partNumber: partTrim,
                            location: userInfo.location,
                            totalQuantity: (+nonFilteredStock[0].totalQuantity) + (+userInfo.partQuantity),
                            availableQuantity: (+nonFilteredStock[0].totalQuantity) + (+userInfo.partQuantity),
                            ebayQuantity: 0,
                            ecomQuantity: 0,
                            subIdArrayValue: subIdArray
                        })
                        //console.log(createFilteredData, "createFilteredData");
                        if (createFilteredData) {
                            let deleteNonFilteredData = await this.NonFilterStockModel.deleteOne({ _id: mongoose.Types.ObjectId(nonFilteredStock[0]._id) }).exec();
                            console.log(deleteNonFilteredData, "deleteNonFilteredData");
                            userInfo.partNumber = partTrim;
                            userInfo.oldQuantity = 0;
                            userInfo.newQuantity = (+nonFilteredStock[0].totalQuantity) + (+userInfo.partQuantity);
                            userInfo.quantityDiff = (+nonFilteredStock[0].totalQuantity) + (+userInfo.partQuantity);
                            userInfo.id = userInfo._id;
                            userInfo.description = `${nonFilteredStock[0].totalQuantity}` + stockHistoryMsg.QUANTITY_INCREASED_BY_ADDING_TO_EXCEL;
                            userInfo.nonFilterRows = {
                                stockId: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0]._id ? nonFilteredStock[0]._id : '',
                                interChange: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].interChange ? nonFilteredStock[0].interChange : '',
                                partNumber: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].partNumber ? nonFilteredStock[0].partNumber : '',
                                totalQuantity: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].totalQuantity ? nonFilteredStock[0].totalQuantity : '',
                                location: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].location ? nonFilteredStock[0].location : '',
                                splittedPartNumber: nonFilteredStock && nonFilteredStock[0] && nonFilteredStock[0].splittedPartNumber ? nonFilteredStock[0].splittedPartNumber : ''
                            }
                            // let productDetailUpdate = await this.ProductDetails.updateOne({_id: mongoose.Types.ObjectId(user._id)}, {
                            //     $set : {
                            //          partQuantity: (+nonFilteredStock[0].totalQuantity) + (+userInfo.partQuantity),
                            //          totalQuantity: (+nonFilteredStock[0].totalQuantity) + (+userInfo.partQuantity),
                            //          availableQuantity: (+nonFilteredStock[0].totalQuantity) + (+userInfo.partQuantity)
                            //     }
                            // })
                            await this.updateHistory(userInfo, 'nonFilter');
                        }
                    } else {
                        let subIdArray = [
                            {
                                subId: userInfo._id,
                                createdDate: getDate(),
                                interChange: '',
                                partNumber: partTrim,
                                partMake: userInfo.partMake,
                                boxNumber: userInfo.boxNumber,
                                location: userInfo.location,
                                status: 0,
                                itemId: '',
                                totalQuantity: (+userInfo.partQuantity),
                                availableQuantity: (+userInfo.partQuantity),
                                ebayQuantity: 0,
                                ecomQuantity: 0,
                                // baseImageURL : userInfo.baseImageURL
                            }
                        ];
                        //console.log(subIdArray, "subIdArray");
                        let createFilteredData = await this.filteredStockModel.create({
                            createdDate: getDate(),
                            modifiedDate: getDate(),
                            interChange: '',
                            partNumber: partTrim,
                            location: userInfo.location,
                            totalQuantity: (+userInfo.partQuantity),
                            availableQuantity: (+userInfo.partQuantity),
                            ebayQuantity: 0,
                            ecomQuantity: 0,
                            subIdArrayValue: subIdArray
                        })
                        //console.log(createFilteredData, "createFilteredData");
                        if (createFilteredData) {
                            userInfo.partNumber = partTrim;
                            userInfo.oldQuantity = 0;
                            userInfo.newQuantity = (+userInfo.partQuantity);
                            userInfo.quantityDiff = (+userInfo.partQuantity);
                            userInfo.id = userInfo._id;
                            userInfo.description = stockHistoryMsg.ADDED_STOCK_FROM_MOBILE;
                            await this.updateHistory(userInfo);
                        }
                    }
                }

            }

        });
        //console.log('userId.revertId', userInfo.revertId)


        // if (userInfo.revertId && userInfo.revertId != '' && userInfo.revertId != 'NA') {
        //     console.log(userInfo.revertId, "revertId in line no 348");
        //     let revertIdDetails = await this.ProductDetails.find({ _id: mongoose.Types.ObjectId(userInfo.revertId) }).exec();
        //     // console.log(revertIdDetails, "revertIdDetails");
        //     if (revertIdDetails && revertIdDetails.length == 1) {
        //         let stockDetails = await this.filteredStockModel.find({ partNumber: revertIdDetails[0].partNumber }).exec();
        //         //  console.log(stockDetails, "stockDetails");
        //         if (stockDetails && stockDetails.length == 1) {
        //             let revertMatchStock = stockDetails[0].subIdArrayValue.filter(x => x.subId.toString() == userInfo.revertId.toString());
        //             //  console.log(revertMatchStock, "revertMatchStock");
        //             let noMatchStock = stockDetails[0].subIdArrayValue.filter(x => x.subId.toString() != userInfo.revertId.toString());
        //             // console.log(noMatchStock, "noMatchStock in line no 340");
        //             if (revertMatchStock && revertMatchStock.length == 1) {
        //                 stockDetails[0].totalQuantity = stockDetails[0].totalQuantity - revertMatchStock[0].totalQuantity;
        //                 stockDetails[0].availableQuantity = stockDetails[0].availableQuantity - revertMatchStock[0].availableQuantity;
        //                 revertMatchStock[0].totalQuantity = 0;
        //                 revertMatchStock[0].availableQuantity = 0;
        //             }
        //             noMatchStock.concat(revertMatchStock[0]);
        //             //  console.log(noMatchStock, "noMatchStock in line no 348");
        //             let stockUpdate = await this.filteredStockModel.updateOne({ partNumber: revertIdDetails[0].partNumber }, {
        //                 $set: {
        //                     modifiedDate: getDate(),
        //                     totalQuantity: stockDetails[0].totalQuantity,
        //                     availableQuantity: stockDetails[0].availableQuantity,
        //                     subIdArrayValue: noMatchStock
        //                 }
        //             }).exec();
        //             // console.log(stockUpdate, "stockUpdate");
        //         }
        //         let revertProductUpdate = await this.ProductDetails.updateOne({ _id: userInfo.revertId }, {
        //             $set: {
        //                 partQuantity: 0,
        //                 totalQuantity: 0,
        //                 availableQuantity: 0,
        //                 modifiedDate: getDate()
        //             }
        //         }).exec();
        //         if (revertProductUpdate) {
        //             //  console.log(revertProductUpdate, "revertProductUpdate");
        //             userInfo.partNumber = revertIdDetails[0].partNumber;
        //             userInfo.oldQuantity = +revertIdDetails[0].totalQuantity;
        //             userInfo.newQuantity = 0;
        //             userInfo.quantityDiff = 0 - (+revertIdDetails[0].totalQuantity);
        //             //userInfo.revertId = +revertIdDetails[0]._id;
        //             userInfo.description = stockHistoryMsg.STOCK_DECREASED_AND_ADDED_TO_NEW_ITEM;
        //             await this.updateHistory(userInfo);
        //         }
        //     }

        // }
    }




    async updatePlacementListValue(request, userId) {
        try {
            let updatePlacementList: any = await this.settingModel.updateOne({}, {
                $set: {
                    "OtherInfo.Placement": request.Placement
                }
            }).exec();
            if (updatePlacementList) {
                return { isOk: true, message: 'Placement updated successfully' }
            } else {
                return { isOk: false, message: 'Placement updation failed' }
            }

        } catch (error) {
            console.log(error, "error in line 1483");
        }
    }

    async updateColorListValue(request, userId) {
        try {
            let updatePlacementList: any = await this.settingModel.updateOne({}, {
                $set: {
                    "OtherInfo.Colors": request.Colors
                }
            }).exec();
            if (updatePlacementList) {
                return { isOk: true, message: 'Color updated successfully' }
            } else {
                return { isOk: false, message: 'Color updation failed' }
            }

        } catch (error) {
            console.log(error, "error in line 1483");
        }
    }




}


